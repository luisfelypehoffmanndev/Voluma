import { useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Animated, {
  LayoutAnimationConfig,
  useAnimatedRef,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  addExerciseToRoutine,
  addExerciseToSession,
  addSet,
  completeSession,
  createExercise,
  getSession,
  listExercises,
  listRoutines,
  listSessionSets,
  removeRoutineExercise,
  removeSet,
  setSessionExerciseOrder,
  setSessionExerciseSets,
  setSessionExerciseTargets,
  skipSessionExercise,
  targetsForWeek,
  unskipSessionExercise,
  updateSet,
  type WeekExercise,
} from '@/db/repo';
import type { ExerciseKind, SessionSet, Targets } from '@/domain/types';
import { applyOrder } from '@/domain/order';
import { linkSourceName, routineLink, type RoutineLink } from '@/domain/presets';
import { formatDistance, formatDuration, runTargetsFromSets } from '@/domain/run';
import { allDone, countSets, nextSetIndex, type SetDraft, sameSetDrafts } from '@/domain/sets';
import { sameTargets, targetsFromSets } from '@/domain/targets';
import { everyWeekday, fromDateKey, weekStartKey, weekdayName, weekdayOf } from '@/domain/week';
import { bumpData, useQuery } from '@/store/data';
import { useAuth } from '@/sync/auth';
import { colors, layout, radius, spacing, theme } from '@/theme/tokens';
import { useFlag, useListMotion, useScrollAnimated } from '@/ui/motion';
import { confirm } from '@/ui/haptics';
import { BUTTON_HEIGHT, Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ConfirmModal, ConfirmOverlay } from '@/ui/ConfirmModal';
import { CheckCell } from '@/ui/CheckCell';
import { artSlugFor } from '@/movements/library';
import { DEFAULT_RUN_TARGETS, DEFAULT_TARGETS, ExercisePicker } from '@/ui/ExercisePicker';
import { Reveal } from '@/ui/Reveal';
import { ReorderableList } from '@/ui/ReorderableList';
import { EmptyState } from '@/ui/EmptyState';
import { LoadError } from '@/ui/LoadError';
import { Header, Screen } from '@/ui/Screen';
import { SessionHud } from '@/ui/session/SessionHud';
import { TourTarget } from '@/ui/tour/TourTarget';
import { SetRow } from '@/ui/SetRow';
import { COMMIT_DELAY, TargetsEditor } from '@/ui/TargetsEditor';
import { Body, Label, Meta } from '@/ui/Text';
import { ActionSheet, type SheetAction } from '@/ui/ActionSheet';
import { UndoToast, type UndoOffer } from '@/ui/UndoToast';
import { useWriteBehind } from '@/ui/useWriteBehind';
import { ChevronRightIcon, MoreIcon, PlusIcon } from '@/ui/icons';

/**
 * Registro do treino de um dia.
 *
 * Musculacao e por serie: cada serie tem reps e carga proprios, para comportar
 * rampa de aquecimento ou carga que varia ao longo do exercicio. O card comeca
 * fechado, mostrando so o resumo; tocar no nome do exercicio expande e revela
 * a lista de series, cada uma com seu proprio par de steppers.
 *
 * Corrida continua por exercicio inteiro, sem expandir: distancia e tempo nao
 * fazem sentido fatiados em "serie", e a mecanica antiga — os mesmos steppers
 * empilhados da tela do dia no Plano, o mesmo debounce — segue valendo para
 * ela sem mudanca (ver `RunExerciseCard`).
 *
 * Cada exercicio grava sozinho quando a mao para, e o numero do topo — o peso
 * agregado do dia — atualiza junto. Mesmo assim o treino tem fim: a barra fixa
 * no rodape ("Finalizar treino · 3 de 5") fecha a sessao e leva ao resultado.
 * Sem ela sair era descer a seta e nada acontecer, e o usuario nunca sabia se
 * o treino tinha "acabado".
 */
export default function SessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  /**
   * `liveUpdates: false` porque ESTA tela e a dona do dado enquanto esta
   * aberta.
   *
   * Cada card mantem o estado otimista do que o usuario acabou de tocar, e a
   * escrita correspondente e adiada e coalescida (`useWriteBehind`). Recarregar
   * em cima da propria escrita nao traria informacao nenhuma — o banco so
   * confirmaria o que a tela ja mostra — e custava caro no pior momento
   * possivel: `loadSession` resolve a cascata de alvos da semana inteira, e ela
   * caia junto com o re-render da lista exatamente no instante do toque. Era o
   * que engasgava a contagem do volume, que roda na JS thread.
   *
   * Continua recarregando ao montar, ao voltar o foco (o usuario pode ter
   * registrado algo em outra tela) e via `reload()` — usado quando a LISTA
   * muda de verdade, ao adicionar ou remover um exercicio.
   */
  const { data, loading, error, reload } = useQuery(useCallback(() => loadSession(id), [id]), {
    liveUpdates: false,
  });

  /**
   * O que os cards estao mostrando AGORA, por exercicio.
   *
   * O numero do topo era uma consulta propria ao banco (`listSessionSets` +
   * `totalVolume`), entao so mudava depois de escrita + `bumpData` + recarga —
   * e quando a escrita falhava, nunca mudava. Agora ele e a soma do que esta na
   * tela: responde no mesmo quadro do toque, e a contagem de `CountingStat`
   * dispara na hora. O contador de concluidos, na linha de baixo, segue a mesma
   * regra pelo mesmo motivo.
   *
   * E um mapa de sobreposicao, nao a verdade inteira: quem nunca reportou cai
   * no que veio do banco em `loadSession`, entao a primeira renderizacao ja
   * mostra o numero certo, sem passar por zero — o que faria a contagem animar
   * do nada ao abrir a tela.
   */
  const [drafts, setDrafts] = useState<Record<string, ExerciseDraft>>({});

  const reportDraft = useCallback((exerciseId: string, draft: ExerciseDraft) => {
    setDrafts((current) => {
      const previous = current[exerciseId];
      if (
        previous &&
        previous.done === draft.done &&
        previous.volume === draft.volume &&
        previous.doneSets === draft.doneSets &&
        previous.totalSets === draft.totalSets
      ) {
        return current;
      }
      return { ...current, [exerciseId]: draft };
    });
  }, []);

  const [picking, setPicking] = useState(false);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollAnimated = useScrollAnimated();

  /**
   * A altura de cada card, para rolar ate o proximo exercicio quando um acaba.
   *
   * Altura, e nao posicao: `onLayout` de um filho da `ReorderableList` mede
   * contra a propria linha, entao `y` daria sempre zero. A altura, sim, e
   * confiavel — e a soma das anteriores (mais o `gap`) e a posicao.
   */
  const heights = useRef(new Map<string, number>());
  const reportHeight = useCallback((key: string, height: number) => {
    heights.current.set(key, height);
  }, []);
  const listMotion = useListMotion();
  const [undo, setUndo] = useState<UndoOffer | null>(null);
  /** As series que cada pulo desmarcou, para o "Desfazer" da lista devolve-las. */
  const skippedMarks = useRef(new Map<string, string[]>());

  /**
   * Um "termine o que esta pendente" por card, para o Finalizar esperar.
   *
   * Cada card grava com atraso (`useWriteBehind`). Finalizar sem esperar
   * perderia o ultimo toque — e justamente o mais comum: marcar o ultimo
   * exercicio e ir direto para o botao. `completeSession` descartaria as
   * series ainda nao gravadas como "nunca marcadas", e o resultado mostraria
   * um volume menor que o da tela.
   */
  const settlers = useRef(new Map<string, () => Promise<void>>());
  const registerSettle = useCallback((key: string, settle: (() => Promise<void>) | null) => {
    if (settle) settlers.current.set(key, settle);
    else settlers.current.delete(key);
  }, []);
  const [confirmingFinish, setConfirmingFinish] = useState(false);
  const [finishing, setFinishing] = useState(false);

  /** O exercicio escolhido no seletor, esperando "So hoje" ou "Toda segunda". */
  const [pendingPick, setPendingPick] = useState<{
    id: string;
    name: string;
    kind: ExerciseKind;
  } | null>(null);

  /**
   * "Pular hoje": sai desta sessao, o plano fica. Nao pergunta nada — e barato
   * de reverter, entao a protecao e o "Desfazer", nao um "tem certeza?".
   */
  // `reload` ja e estavel (`useQuery` o memoiza), entao os cards memoizados
  // podem recebe-lo direto sem derrubar o `memo`.
  const skipToday = useCallback(
    async (sessionId: string, item: SessionExercise) => {
      const unmarked = await skipSessionExercise(sessionId, item.exerciseId);
      skippedMarks.current.set(item.exerciseId, unmarked);
      bumpData();
      reload();
      setUndo({
        id: Date.now(),
        message: `Pulado: ${item.exerciseName}`,
        onUndo: () => {
          // Devolve tambem as series que o pulo desmarcou.
          void unskipSessionExercise(sessionId, item.exerciseId, unmarked).then(() => {
            bumpData();
            reload();
          });
        },
      });
    },
    [reload],
  );

  /** Marcou uma serie: o aviso confirma que gravou e oferece o "Desfazer". */
  const reportSetDone = useCallback((message: string, onUndo: () => void) => {
    setUndo({ id: Date.now(), message, onUndo });
  }, []);

  /**
   * A ordem que o usuario acabou de arrastar, na frente do que veio do banco.
   *
   * Sem `reload()` depois do drop: a tela e a dona do dado (ver `liveUpdates`
   * acima), e recarregar recriaria todos os cards com escrita adiada pendente
   * so para confirmar uma ordem que a tela ja mostra.
   */
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);

  const reorder = useCallback(
    (exerciseIds: string[]) => {
      setLocalOrder(exerciseIds);
      void setSessionExerciseOrder(id, exerciseIds).then(() => bumpData());
    },
    [id],
  );

  const loaded = data?.items;
  const items = useMemo(
    () => (loaded && localOrder ? applyOrder(loaded, localOrder, exerciseKey) : loaded),
    [loaded, localOrder],
  );

  /**
   * O treino contado em SERIES, com o rascunho da tela na frente do banco.
   *
   * Exercicios era uma unidade grossa demais para o meio do treino: marcar a
   * terceira de quatro series nao mexia em nada no cabecalho nem no botao.
   */
  const counts = useMemo(() => {
    const list = (items ?? []).map((item) => {
      const draft = drafts[item.exerciseId];
      if (draft) {
        return {
          done: draft.done,
          rows: Array.from({ length: draft.totalSets }, (_, index) => ({
            done: index < draft.doneSets,
          })),
        };
      }
      return { done: item.done, rows: item.rows };
    });
    return countSets(list);
  }, [items, drafts]);

  const orderKeys = useMemo(() => (items ?? []).map(exerciseKey), [items]);

  /**
   * Rola ate o exercicio seguinte ao que acabou.
   *
   * A posicao sai da soma das alturas anteriores (`heights`) mais o `gap` da
   * lista: `onLayout` de um filho da `ReorderableList` mede contra a propria
   * linha, entao `y` viria sempre zero.
   */
  const scrollToExercise = useCallback(
    (finishedKey: string) => {
      const index = orderKeys.indexOf(finishedKey) + 1;
      if (index <= 0 || index >= orderKeys.length) return;
      const y = orderKeys
        .slice(0, index)
        .reduce((sum, key) => sum + (heights.current.get(key) ?? 0) + layout.cardGap, 0);
      scrollRef.current?.scrollTo({ y, animated: scrollAnimated });
    },
    [orderKeys, scrollRef, scrollAnimated],
  );

  /** O exercicio da vez: o primeiro que ainda nao acabou. E ele que nasce aberto. */
  const currentKey = useMemo(() => {
    const current = (items ?? []).find((item) => !(drafts[item.exerciseId]?.done ?? item.done));
    return current ? exerciseKey(current) : null;
  }, [items, drafts]);

  // Sair da tela e o melhor momento para tentar subir: o treino acabou de ser
  // registrado e normalmente o usuario ja saiu da area morta da academia. Se
  // falhar, a outbox segura.
  useEffect(() => () => void useAuth.getState().runSync(), []);

  if (error) {
    return (
      <Screen>
        <Header title="Treino" back />
        <LoadError error={error} onRetry={reload} />
      </Screen>
    );
  }

  if (loading || !data?.session) {
    return (
      <Screen>
        <Header title="Treino" back />
        <ActivityIndicator color={colors.textSecondary} />
      </Screen>
    );
  }

  const { session, catalog, routineId, linked, skippedItems } = data;
  // `items` ja saiu de `data` la em cima, para a soma do volume — aqui so o
  // estreitamento de tipo, que o `if` de carregamento acima ja garantiu.
  const exercises = items ?? [];
  const date = fromDateKey(session.date);
  const used = new Set(exercises.map((item) => item.exerciseId));

  // "toda segunda" / "todo sábado" — o alcance de tudo que mexe no plano.
  const everyDay = everyWeekday(weekdayOf(date));
  const pending = counts.total - counts.done;

  /**
   * Adicionar pergunta o alcance: "So hoje" ou "Toda segunda".
   *
   * Antes era sempre recorrente, avisado numa linha cinza que ninguem lia — o
   * usuario achava que adicionava so no treino de hoje e o exercicio aparecia
   * em toda segunda dali pra frente.
   *
   * "So hoje" nao precisou de modelo novo: series gravadas de um exercicio fora
   * da rotina ja aparecem no fim da lista (ver `loadSession`), entao basta
   * materializa-las nesta sessao.
   */
  const addExercise = async (pick: { id: string; kind: ExerciseKind }, scope: 'today' | 'plan') => {
    const targets = pick.kind === 'run' ? DEFAULT_RUN_TARGETS : DEFAULT_TARGETS;
    if (scope === 'plan' && routineId) {
      await addExerciseToRoutine(routineId, pick.id, targets);
    } else {
      await addExerciseToSession(session.id, pick.id, targets);
    }
    bumpData();
    setPendingPick(null);
    setPicking(false);
    reload();
  };

  /**
   * Sem rotina (sessao sem dia da semana) nao ha "toda segunda": adiciona direto.
   *
   * Um exercicio pulado hoje continua no seletor, e escolhe-lo o traz de volta
   * (com as series que ja tinha), sem perguntar o alcance: adiciona-lo de novo
   * criaria uma segunda linha do mesmo exercicio, escondida pelo pulo.
   */
  const choose = (pick: { id: string; name: string; kind: ExerciseKind }) => {
    if (session.skippedExerciseIds.includes(pick.id)) void restoreSkipped(pick.id);
    else if (routineId) setPendingPick(pick);
    else void addExercise(pick, 'today');
  };

  const restoreSkipped = async (exerciseId: string) => {
    // Devolve tambem as series que o pulo desmarcou, enquanto a tela lembra delas.
    await unskipSessionExercise(session.id, exerciseId, skippedMarks.current.get(exerciseId));
    skippedMarks.current.delete(exerciseId);
    bumpData();
    setPicking(false);
    reload();
  };

  const finish = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      await Promise.all([...settlers.current.values()].map((settle) => settle()));
      await completeSession(session.id);
      confirm();
      bumpData();
      router.replace(`/result/${session.id}`);
    } finally {
      setFinishing(false);
    }
  };

  // O exercicio da vez e a serie em que a pessoa esta, para o topo da tela.
  const currentItem = exercises.find((item) => exerciseKey(item) === currentKey) ?? null;
  const currentDraft = currentItem ? drafts[currentItem.exerciseId] : undefined;
  const currentDone =
    currentDraft?.doneSets ?? currentItem?.rows.filter((row) => row.done).length ?? 0;
  const currentTotal = currentDraft?.totalSets ?? currentItem?.rows.length ?? 0;
  const currentSetLabel =
    currentTotal > 0 ? `Série ${Math.min(currentDone + 1, currentTotal)} de ${currentTotal}` : null;

  const footerBottom = insets.bottom + spacing.sm;

  return (
    <Screen
      overlay={
        <>
          {exercises.length > 0 || session.completedAt ? (
            // Vidro, nunca accent: o accent desta tela e a serie da vez (§2).
            <View style={[styles.footer, { paddingBottom: footerBottom }]}>
              {session.completedAt ? (
                <Button
                  label="Ver resultado"
                  onPress={() => router.push(`/result/${session.id}`)}
                />
              ) : (
                <Button
                  label={
                    finishing
                      ? 'Finalizando…'
                      : `Finalizar treino (${counts.done} de ${counts.total} séries)`
                  }
                  disabled={finishing}
                  onPress={() => (pending > 0 ? setConfirmingFinish(true) : void finish())}
                />
              )}
            </View>
          ) : null}
          <UndoToast
            offer={undo}
            onExpire={() => setUndo(null)}
            // Acima da barra de finalizar, nunca por cima dela.
            bottom={footerBottom + BUTTON_HEIGHT + spacing.xl}
          />

        </>
      }
    >
      {/* O HUD fica FORA do fade: o topo fixo e o painel do treino, e ele
          nao some nem rola (design.md, "HUD da sessão"). */}
      <SessionHud
        title={data.title}
        current={currentItem?.exerciseName ?? null}
        currentSet={currentSetLabel}
      />

      <Reveal style={styles.reveal}>

      {/* `skipEntering` so vale para a PRIMEIRA renderizacao: sem ele a lista
          inteira entraria em cascata toda vez que a tela abre ou que o
          `useQuery` troca o placeholder pelos dados — que e a animacao de
          "tudo que entra na tela" que ficou deliberadamente de fora. */}
      <LayoutAnimationConfig skipEntering>
      <Animated.ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 120 }]}
        showsVerticalScrollIndicator={false}
        // Sem isto, com o teclado do peso aberto, o primeiro toque em qualquer
        // outro lugar so fecha o teclado e se perde.
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {exercises.length > 0 ? (
          <ReorderableList
            data={exercises}
            keyOf={exerciseKey}
            onReorder={reorder}
            scrollableRef={scrollRef}
            gap={layout.cardGap}
            renderItem={(item) => (
              <ExerciseCard
                item={item}
                sessionId={session.id}
                everyDay={everyDay}
                linked={linked}
                onDraft={reportDraft}
                onStructuralChange={reload}
                onSkip={skipToday}
                registerSettle={registerSettle}
                isCurrent={exerciseKey(item) === currentKey}
                onMeasure={reportHeight}
                onFinished={scrollToExercise}
                onSetDone={reportSetDone}
              />
            )}
          />
        ) : null}

        {/* Pulado nao some: fica aqui, com o "Desfazer" sempre a mao. O aviso
            de baixo dura poucos segundos, e nos dois testes ele passou batido. */}
        {skippedItems.length > 0 ? (
          <Animated.View layout={'layout' in listMotion ? listMotion.layout : undefined}>
            <Card>
              <Label>PULADOS HOJE</Label>
              {skippedItems.map((skippedItem) => (
                <View key={skippedItem.id} style={styles.skippedRow}>
                  <Body numberOfLines={1} style={styles.skippedName}>
                    {skippedItem.name}
                  </Body>
                  <Button
                    variant="inline"
                    label="Desfazer"
                    accessibilityLabel={`Desfazer, trazer ${skippedItem.name} de volta`}
                    onPress={() => {
                      setUndo(null);
                      void restoreSkipped(skippedItem.id);
                    }}
                  />
                </View>
              ))}
            </Card>
          </Animated.View>
        ) : null}

        {exercises.length === 0 ? (
          <EmptyState
            title="Nenhum exercício hoje"
            message="Adicione um movimento para registrar o treino."
            action={{ label: 'Adicionar exercício', onPress: () => setPicking(true) }}
          />
        ) : (
          // Anda junto com os cards quando um deles abre; sem a transicao ele
          // pulava para o lugar final no primeiro quadro.
          <Animated.View layout={'layout' in listMotion ? listMotion.layout : undefined}>
            <Pressable style={styles.addExercise} onPress={() => setPicking(true)}>
              <PlusIcon size={16} color={colors.textPrimary} />
              <Body style={styles.addExerciseText}>Adicionar exercício</Body>
            </Pressable>
          </Animated.View>
        )}
      </Animated.ScrollView>
      </LayoutAnimationConfig>
      </Reveal>

      <ExercisePicker
        visible={picking}
        catalog={catalog}
        usedIds={used}
        onClose={() => {
          setPendingPick(null);
          setPicking(false);
        }}
        // Com a pergunta "so hoje / no plano" aberta, o voltar fecha so ela.
        onBack={() => {
          if (pendingPick == null) return false;
          setPendingPick(null);
          return true;
        }}
        onPick={(exerciseId) => {
          const picked = catalog.find((exercise) => exercise.id === exerciseId);
          if (picked) choose(picked);
        }}
        onCreate={async (name, muscleGroup, kind) => {
          const exercise = await createExercise(name, muscleGroup, kind);
          choose(exercise);
        }}
      >
        {/* Uma camada DENTRO do seletor, e nao um segundo `Modal`: modal
            aninhado fechando junto com o de fora deixava o iOS com uma camada
            invisivel que travava todo toque depois do "So hoje". Tocar fora
            volta para a lista. */}
        <ConfirmOverlay
          visible={pendingPick != null}
          title={`Adicionar ${pendingPick?.name ?? ''}`}
          message={
            linked
              ? `Só neste treino, ou no plano de ${everyDay} a partir de agora? No plano, o dia deixa de seguir ${linkSourceName(linked)} e não recebe mais as mudanças do instrutor.`
              : `Só neste treino, ou no plano de ${everyDay} a partir de agora?`
          }
          cancelLabel="Só hoje"
          confirmLabel={everyDay.charAt(0).toUpperCase() + everyDay.slice(1)}
          onCancel={() => pendingPick && void addExercise(pendingPick, 'today')}
          onConfirm={() => pendingPick && void addExercise(pendingPick, 'plan')}
          onClose={() => setPendingPick(null)}
        />
      </ExercisePicker>

      <ConfirmModal
        visible={confirmingFinish}
        title={`Finalizar com ${pending} ${pending === 1 ? 'série pendente' : 'séries pendentes'}?`}
        message="As séries não marcadas não contam no total de hoje."
        cancelLabel="Voltar ao treino"
        confirmLabel="Finalizar"
        onClose={() => setConfirmingFinish(false)}
        onConfirm={() => void finish()}
      />
    </Screen>
  );
}

/**
 * De onde vieram os numeros que estao na tela.
 *
 * Nao diz se o exercicio foi feito — isso e o `done`, e quem responde por ele e
 * a caixa de marcar. Um exercicio pode ter numeros ajustados e ainda nao ter
 * sido levantado.
 *
 * **Todos tem que caber na mesma linha que "concluído", e num comprimento
 * parecido.** Marcar troca este rotulo, e a versao anterior ia de 18-21
 * caracteres ("ajustado neste treino") para 9: a linha mudava de quebra e o
 * card inteiro pulava de altura no momento do toque. Sao rotulos de fonte do
 * dado, nao frases — o §8 do brief ja pedia substantivo + dado.
 */
const SOURCE_LABEL: Record<ItemSource, string> = {
  edited: 'editado por você',
  preset: 'da academia',
  lastActual: 'igual à última vez',
  plan: 'do seu plano',
};

/**
 * O volume de UM exercicio a partir do rascunho que esta na tela — o mesmo
 * numero que `totalVolume` daria depois que a escrita cair no banco.
 *
 * Existe para o topo da tela nao depender do banco: somando isto sobre os
 * exercicios, o "Volume levantado" responde no mesmo quadro do toque, e a
 * contagem do `CountingStat` dispara na hora em vez de esperar escrita +
 * `bumpData` + recarga. Segue a regra de `setVolume` (`src/domain/volume.ts`):
 * exercicio nao concluido nao conta — e alvo, nao carga levantada.
 *
 * Corrida entra pela mesma conta que o banco faz: uma linha so, com os reps e
 * a carga dos alvos (normalmente zero — corrida nao levanta peso), nunca a
 * distancia, que tem card proprio e unidade propria.
 */
function draftVolume(
  kind: ExerciseKind,
  done: boolean,
  rows: readonly SetDraft[],
  targets: Targets,
): number {
  // Corrida nao se fatia: o `done` dela e do exercicio inteiro.
  if (kind === 'run') return done ? targets.reps * targets.weightKg : 0;
  // Serie a serie: metade do exercicio marcada e o estado normal no meio do
  // treino, e o numero do topo tem que acompanhar cada caixa.
  return rows.reduce((sum, row) => sum + (row.done ? row.reps * row.weightKg : 0), 0);
}

/**
 * O que um card esta mostrando AGORA, para o topo e o rodape da tela somarem
 * sem consultar o banco.
 *
 * `doneSets`/`totalSets` existem porque o cabecalho conta series: o card e o
 * unico que sabe quantas linhas tem na tela antes da escrita cair.
 */
type ExerciseDraft = {
  done: boolean;
  volume: number;
  doneSets: number;
  totalSets: number;
};

type ItemSource = 'edited' | 'preset' | 'lastActual' | 'plan';

type SessionExercise = {
  /** O id do `routine_exercise`, ou o do exercicio quando ele nao esta na rotina. */
  id: string;
  exerciseId: string;
  exerciseName: string;
  exerciseKind: ExerciseKind;
  targets: Targets;
  /**
   * As series do exercicio, uma por linha — vazio na corrida, que nao usa o
   * editor por serie. `id: null` numa linha significa que ela ainda nao existe
   * no banco (nada foi gravado nesta sessao; a linha e sintetica, a partir do
   * plano). Ver `rowsForExercise`.
   */
  rows: SetDraft[];
  /** Marcado como feito: e o que entra no peso levantado do dia. */
  done: boolean;
  source: ItemSource;
  /** Um exercicio so sai da rotina se estiver nela. */
  routineExerciseId: string | null;
};

/**
 * Compara dois `SessionExercise` por VALOR, campo a campo — nunca por
 * referencia.
 *
 * `loadSession` (mais abaixo) reconstroi `items` do zero a cada recarga:
 * `items.push({ ... })` cria um objeto NOVO por exercicio, inclusive os que
 * nao mudaram nem um pouco. Isso significa que todo `item` passado a
 * `ExerciseCard` e sempre uma referencia nova — a comparacao rasa padrao do
 * `memo` (que compara por referencia) nunca bloquearia re-render nenhum, e o
 * `memo` abaixo seria um no-op. Por isso o comparador tem que ser por valor.
 */
function sameSessionExercise(a: SessionExercise, b: SessionExercise): boolean {
  return (
    a.id === b.id &&
    a.exerciseId === b.exerciseId &&
    a.exerciseName === b.exerciseName &&
    a.exerciseKind === b.exerciseKind &&
    a.done === b.done &&
    a.source === b.source &&
    a.routineExerciseId === b.routineExerciseId &&
    sameTargets(a.targets, b.targets) &&
    sameSetDrafts(a.rows, b.rows)
  );
}

/**
 * Um exercicio do treino: os numeros, e a caixa que decide se eles contam.
 *
 * So decide o roteamento por `kind` — a mecanica de musculacao (series
 * independentes, card que expande) e a de corrida (um alvo so, sem expandir)
 * divergem demais para caber no mesmo corpo de funcao sem um `if` a cada
 * linha. A mesma divisao que `TargetsEditor` ja faz internamente.
 *
 * `memo` aqui e defensivo, nao otimizacao especulativa: cada card carrega a
 * arte do movimento e uma lista de series com estado proprio, e qualquer
 * `setState` na raiz desta tela redesenharia todos eles. Usa o comparador de
 * valor `sameSessionExercise` — ver o comentario dela — em vez da comparacao
 * rasa padrao, que `loadSession` derrota sempre.
 */
type CardProps = {
  item: SessionExercise;
  sessionId: string;
  /** Avisa a tela do estado otimista deste card — ver `drafts` em `SessionScreen`. */
  onDraft: (exerciseId: string, draft: ExerciseDraft) => void;
  /** Para quando a LISTA muda (exercicio removido), nao os numeros dele. */
  onStructuralChange: () => void;
  /** "toda segunda" — para o menu dizer de qual dia o exercicio sai. */
  everyDay: string;
  /** O dia segue a ficha da academia ou o instrutor: remover do plano desvincula, e o menu avisa. */
  linked: RoutineLink;
  /** "Pular hoje". Quem cuida do "Desfazer" e a tela, nao o card que some. */
  onSkip: (sessionId: string, item: SessionExercise) => void;
  /** Entrega a tela um jeito de esperar as escritas pendentes deste card. */
  registerSettle: (key: string, settle: (() => Promise<void>) | null) => void;
  /**
   * Este e o exercicio da vez (o primeiro que ainda nao acabou): nasce aberto.
   *
   * Com cinco exercicios fechados, o treino inteiro ficava atras de cinco
   * toques — e quem esta entre series nao devia precisar de nenhum.
   */
  isCurrent: boolean;
  /** A altura do card, para a tela saber onde o proximo comeca. */
  onMeasure: (key: string, height: number) => void;
  /** A ultima serie acabou de ser marcada: a tela rola ate o proximo. */
  onFinished: (key: string) => void;
  /** Uma serie foi marcada: a tela mostra o aviso com "Desfazer". */
  onSetDone: (message: string, onUndo: () => void) => void;
};

const ExerciseCard = memo(
  function ExerciseCard(props: CardProps) {
    return props.item.exerciseKind === 'run' ? (
      <RunExerciseCard {...props} />
    ) : (
      <StrengthExerciseCard {...props} />
    );
  },
  // `onDraft` e `onStructuralChange` vem memoizados da tela, entao comparar por
  // referencia aqui e correto — ver `reportDraft` e o `reload` de `useQuery`.
  (prev, next) =>
    prev.sessionId === next.sessionId &&
    prev.everyDay === next.everyDay &&
    prev.linked === next.linked &&
    prev.onDraft === next.onDraft &&
    prev.onStructuralChange === next.onStructuralChange &&
    prev.onSkip === next.onSkip &&
    prev.registerSettle === next.registerSettle &&
    prev.isCurrent === next.isCurrent &&
    prev.onMeasure === next.onMeasure &&
    prev.onFinished === next.onFinished &&
    prev.onSetDone === next.onSetDone &&
    sameSessionExercise(prev.item, next.item),
);

/**
 * "Remover do plano": o exercicio sai da rotina daquele dia da semana, a partir
 * de agora, e o que estava gravado nesta sessao zera junto.
 *
 * Zerar em vez de so tirar da rotina importa: deixar as series vivas manteria
 * o volume de um movimento que nao esta mais na lista. `sets: 0` nao insere
 * linha nenhuma, entao o `done` daqui e indiferente. Compartilhado pelos dois
 * tipos de card porque a regra nao muda com `kind` — so o formato das series
 * gravadas muda.
 *
 * Esta era a lixeira colada na caixa de concluido, a um toque e sem pergunta —
 * e apagava do plano de TODA semana quem so queria tirar o exercicio de hoje.
 * Agora so roda depois do "Remover" do `ExerciseMenu`.
 */
async function removeFromPlan(sessionId: string, item: SessionExercise): Promise<void> {
  await removeRoutineExercise(item.routineExerciseId!);
  await setSessionExerciseTargets(
    sessionId,
    item.exerciseId,
    item.exerciseKind,
    { sets: 0, reps: 0, weightKg: 0, distanceKm: 0, durationMin: 0 },
    false,
  );
  bumpData();
}

/**
 * O ⋯ do card e o menu que ele abre.
 *
 * Nunca ao lado de uma caixa de concluido: a lixeira antiga ficava colada
 * nela, e errar o toque por alguns pixels apagava um exercicio do plano. Na
 * corrida, cuja caixa mora no cabecalho, o ⋯ fica do outro lado do nome; na
 * musculacao as caixas sao das series, e o ⋯ vai para a direita do cabecalho,
 * ao lado do chevron.
 *
 * `beforeLeave` roda antes de o exercicio sair da lista: descarta a escrita
 * adiada do card. Sem isso o flush do unmount regravaria as series depois de o
 * pulo ou a remocao as zerarem, e o volume do dia contaria um exercicio que nao
 * esta mais na tela.
 */
function ExerciseMenu({
  item,
  sessionId,
  everyDay,
  linked,
  onSkip,
  onStructuralChange,
  beforeLeave,
  extraActions = [],
}: Pick<
  CardProps,
  'item' | 'sessionId' | 'everyDay' | 'linked' | 'onSkip' | 'onStructuralChange'
> & {
  beforeLeave: () => void;
  /**
   * Acoes do card que nao existem para todo tipo de exercicio — hoje, remover
   * uma serie da musculacao.
   *
   * Moram aqui, e nao numa lixeira na linha da serie: a linha fica na faixa do
   * polegar e ao lado da caixa de marcar, que e exatamente onde a rodada
   * passada tirou o que apaga sem perguntar.
   */
  extraActions?: readonly SheetAction[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        hitSlop={{ top: 16, bottom: 16, left: 16, right: 12 }}
        onPress={() => setOpen(true)}
        accessibilityLabel={`Mais opções de ${item.exerciseName}`}
        style={styles.more}
      >
        <MoreIcon size={18} color={colors.textSecondary} />
      </Pressable>

      <ActionSheet
        visible={open}
        title={item.exerciseName}
        onClose={() => setOpen(false)}
        actions={[
          ...extraActions,
          {
            label: 'Pular hoje',
            detail: 'só neste treino, o plano não muda',
            onPress: () => {
              beforeLeave();
              onSkip(sessionId, item);
            },
          },
          ...(item.routineExerciseId
            ? [
                {
                  label: 'Remover do plano',
                  detail: `sai de ${everyDay} a partir de agora`,
                  confirm: {
                    title: `Remover ${item.exerciseName} do plano?`,
                    message: linked
                      ? `Sai de ${everyDay} a partir de agora. O dia deixa de seguir ${linkSourceName(linked)} e não recebe mais as mudanças do instrutor.`
                      : `Sai de ${everyDay} a partir de agora. O que já foi registrado continua no histórico.`,
                    confirmLabel: 'Remover',
                  },
                  onPress: () => {
                    beforeLeave();
                    void removeFromPlan(sessionId, item).then(onStructuralChange);
                  },
                },
              ]
            : []),
        ]}
      />
    </>
  );
}

/**
 * Corrida: exatamente a mecanica de antes de existir edicao por serie — um
 * alvo so (distancia/tempo), `TargetsEditor` sempre visivel, sem expandir.
 * Fatiar corrida em "serie" nao faz sentido (ver `run.ts`), entao ela nao
 * ganha o card novo.
 */
function RunExerciseCard(props: CardProps) {
  const { item, sessionId, onDraft } = props;
  const [targets, setTargets] = useState(item.targets);

  /**
   * A caixa e otimista: ela responde ao dedo, nao ao banco.
   *
   * Antes ela era desenhada direto de `item.done`, e por isso o toque so
   * aparecia depois de uma volta inteira — escrita assincrona no SQLite,
   * `bumpData`, TODA tela montada refazendo sua consulta, e so entao o novo
   * `item.done` chegando aqui. O atraso era visivel a olho nu: dava para clicar
   * e esperar a caixa preencher.
   *
   * E a mesma ideia que o rascunho de `targets` logo acima ja usava; a caixa
   * tinha ficado de fora. A diferenca e que aqui a divergencia com o banco dura
   * so o tempo da escrita, e uma falha desfaz (ver o `catch` em `write`).
   */
  const [done, setDone] = useState(item.done);

  // A tela soma o volume e conta os concluidos a partir daqui, nao do banco —
  // e o que faz o numero do topo responder no mesmo quadro do toque.
  useEffect(() => {
    onDraft(item.exerciseId, {
      done,
      volume: draftVolume(item.exerciseKind, done, item.rows, targets),
      // Corrida e uma "serie" so para o contador do cabecalho: ela nao se
      // fatia, e contar zero a faria desaparecer do total.
      doneSets: done ? 1 : 0,
      totalSets: 1,
    });
  }, [onDraft, item.exerciseId, item.exerciseKind, item.rows, done, targets]);

  /**
   * A escrita e adiada e coalescida; o estado da tela nunca espera por ela, e
   * NUNCA e desfeito por ela.
   *
   * O `catch` daqui costumava fazer `setDone(!nextDone)` — desfazer o otimismo
   * quando o SQLite falhava. Era honesto no papel e pessimo na pratica: como
   * toda escrita estava falhando (ver `serializeTransactions` em
   * `src/db/client.ts`), a caixa marcava e desmarcava sozinha, e era isso que
   * parecia "delay". Marcar um exercicio e uma afirmacao do usuario sobre o
   * treino dele; um engasgo de banco nao tem autoridade para revogar. Falhou, o
   * estado continua pendente e a proxima escrita leva tudo junto.
   */
  const { schedule, flush, discard, settle } = useWriteBehind<{ targets: Targets; done: boolean }>(
    useCallback(
      (value) =>
        setSessionExerciseTargets(
          sessionId,
          item.exerciseId,
          item.exerciseKind,
          value.targets,
          value.done,
        )
          // `bumpData` e para as OUTRAS telas (home, calendario, numeros). Esta
          // aqui ja mostra a verdade e nao recarrega com ele — ver
          // `liveUpdates: false` em `SessionScreen`.
          .then(bumpData)
          .catch((error) => console.warn('[Voluma] falha ao gravar', item.exerciseName, error)),
      [sessionId, item.exerciseId, item.exerciseKind, item.exerciseName],
    ),
  );

  const { registerSettle } = props;
  useEffect(() => {
    registerSettle(item.exerciseId, settle);
    return () => registerSettle(item.exerciseId, null);
  }, [registerSettle, item.exerciseId, settle]);

  const toggle = () => {
    // O haptico fica AQUI e nao no agendamento da escrita: o stepper tambem
    // agenda (para um exercicio ja marcado), e vibrar ali dispararia dezenas de
    // pulsos por exercicio. Confirmacao e o gesto da caixa, nao toda escrita.
    confirm();
    const nextDone = !done;
    setDone(nextDone);
    // Marcar leva junto o que estiver no stepper agora, inclusive um ajuste que
    // o usuario acabou de fazer e nunca foi ao banco.
    schedule({ targets, done: nextDone });
  };

  return (
    <Card>
      <View style={[styles.itemHead, styles.itemHeadSpaced]}>
        <ExerciseMenu {...props} beforeLeave={discard} />
        <View style={styles.itemText}>
          <Body numberOfLines={1}>{item.exerciseName}</Body>
          {/* Uma linha, sempre. Encurtar os rotulos torna a quebra improvavel;
              isto a torna impossivel — o card nao pode mudar de altura no
              toque, e nome de exercicio e alvo variam livremente. */}
          <Meta numberOfLines={1}>
            {`${done ? 'concluído' : SOURCE_LABEL[item.source]} · ${runSummary(targets)}`}
          </Meta>
        </View>

        <CheckCell checked={done} onPress={toggle} />
      </View>

      <TargetsEditor
        value={targets}
        kind="run"
        figureSlug={artSlugFor(item.exerciseName)}
        onCommit={(next) => {
          setTargets(next);
          // Ja marcado: o numero novo tem que valer na hora, senao o peso do dia
          // ficaria com a carga antiga ate o usuario desmarcar e marcar de novo.
          // `flush` logo depois porque o `TargetsEditor` ja esperou a mao parar
          // (`COMMIT_DELAY`) antes de chamar isto — agendar de novo somava um
          // segundo debounce igual, e a escrita saia com o dobro do atraso.
          if (done) {
            schedule({ targets: next, done: true });
            flush();
          }
        }}
        resetKey={`${sessionId}:${item.exerciseId}`}
      />
    </Card>
  );
}

/**
 * Musculacao: series independentes, cada uma com reps e carga proprios.
 *
 * O card comeca fechado — so o resumo (`strengthSummary`) na linha de baixo do
 * nome. Tocar no nome expande e revela uma `SetRow` por serie.
 *
 * O rascunho de `rows` segue a MESMA regra que `targets` seguia no card
 * antigo: comeca no que veio do banco e nunca e re-sincronizado depois disso,
 * de proposito (ver o comentario original, hoje em `RunExerciseCard`) — editar
 * uma serie so mexe no rascunho local ate o exercicio ser marcado concluido.
 *
 * A diferenca de granularidade: la, toda edicao reescrevia o exercicio
 * inteiro (`write`, sempre); aqui, so o TOGGLE e o add/remove de serie
 * reescrevem tudo — uma edicao de reps/peso numa serie ja concluida grava so
 * aquela linha (`scheduleRowCommit`, via `updateSet`), para nao pagar o custo
 * de apagar e reinserir N linhas a cada toque num peso so.
 */
function StrengthExerciseCard(props: CardProps) {
  const { item, sessionId, onDraft, isCurrent, onMeasure, onFinished, onSetDone } = props;
  const [rows, setRows] = useState<SetDraft[]>(item.rows);
  // Derivado, nao estado: o exercicio esta feito quando toda serie esta. Dois
  // estados para a mesma verdade e como ela divergia antes.
  const done = allDone(rows);
  const next = nextSetIndex(rows);
  const [expanded, setExpanded] = useState(isCurrent);

  /**
   * O card da vez abre sozinho, e o que acabou fecha: durante o treino a tela
   * mostra um exercicio aberto por vez, o que esta acontecendo agora.
   *
   * Derivado no render, e nao num efeito: `setState` dentro de efeito custa um
   * render em cascata (e o ESLint do projeto o proibe). O padrao do "valor
   * anterior em estado" e o mesmo que `UndoToast` e `history.tsx` ja usam.
   */
  const [wasCurrent, setWasCurrent] = useState(isCurrent);
  if (isCurrent !== wasCurrent) {
    setWasCurrent(isCurrent);
    if (isCurrent) setExpanded(true);
    else if (done) setExpanded(false);
  }

  const rowTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pendingPatches = useRef(
    new Map<string, Partial<Pick<SetDraft, 'reps' | 'weightKg' | 'done'>>>(),
  );

  // A tela soma o volume e conta os concluidos a partir daqui, nao do banco —
  // e o que faz o numero do topo responder no mesmo quadro do toque.
  useEffect(() => {
    onDraft(item.exerciseId, {
      done,
      volume: draftVolume(item.exerciseKind, done, rows, item.targets),
      doneSets: rows.filter((row) => row.done).length,
      totalSets: rows.length,
    });
  }, [onDraft, item.exerciseId, item.exerciseKind, item.targets, done, rows]);

  const commitRowNow = (id: string, patch: Partial<Pick<SetDraft, 'reps' | 'weightKg' | 'done'>>) =>
    updateSet(id, patch)
      .then(bumpData)
      .catch((error) => console.warn('[Voluma] falha ao gravar série', item.exerciseName, error));

  const commitRowRef = useRef(commitRowNow);
  useEffect(() => {
    commitRowRef.current = commitRowNow;
  });

  // Debounce por serie, mesmo numero (`COMMIT_DELAY`) e mesma razao do
  // `TargetsEditor`: curto o bastante para nao se perder ao sair da tela,
  // longo o bastante para tres toques seguidos virarem uma escrita so.
  const scheduleRowCommit = (
    id: string,
    patch: Partial<Pick<SetDraft, 'reps' | 'weightKg' | 'done'>>,
  ) => {
    const existingTimer = rowTimers.current.get(id);
    if (existingTimer) clearTimeout(existingTimer);

    // Mescla com o que ja estava pendente: reps e depois peso, no mesmo
    // instante de mao parada, nao podem fazer o segundo timer sobrescrever o
    // campo que o primeiro ia gravar.
    const merged = { ...pendingPatches.current.get(id), ...patch };
    pendingPatches.current.set(id, merged);

    rowTimers.current.set(
      id,
      setTimeout(() => {
        rowTimers.current.delete(id);
        const toWrite = pendingPatches.current.get(id);
        pendingPatches.current.delete(id);
        if (toWrite) commitRowNow(id, toWrite);
      }, COMMIT_DELAY),
    );
  };

  // Sair da tela no meio do ajuste nao pode perder o ultimo toque — mesmo
  // contrato do `TargetsEditor`, so que um timer por serie em vez de um so.
  useEffect(
    () => () => {
      for (const [id, timer] of rowTimers.current) {
        clearTimeout(timer);
        const pending = pendingPatches.current.get(id);
        if (pending) commitRowRef.current(id, pending);
      }
    },
    [],
  );

  /**
   * Grava o exercicio inteiro com o estado da caixa — mesma mecanica do
   * `RunExerciseCard`, so que substituindo series divergentes em vez de um alvo
   * uniforme, e pelas mesmas duas regras: adiada/coalescida, e **nunca** desfaz
   * o que esta na tela quando falha (ver o comentario la).
   *
   * `inserted` traz os ids reais de volta: sem isso, editar uma serie logo
   * depois de marcar concluido nao encontraria linha para atualizar, porque o
   * rascunho local ainda teria `id: null` nela. So aplica se nada novo entrou
   * na fila nesse meio tempo — senao sobrescreveria uma edicao mais recente do
   * usuario com o retorno de uma escrita ja velha.
   */
  const { schedule, amend, discard, settle } = useWriteBehind<{ rows: SetDraft[] }>(
    useCallback(
      (value) =>
        setSessionExerciseSets(
          sessionId,
          item.exerciseId,
          value.rows.map((row) => ({ reps: row.reps, weightKg: row.weightKg, done: row.done })),
        )
          .then((inserted) => {
            setRows((current) =>
              sameSetDrafts(
                current.map((row) => ({ ...row, id: null })),
                inserted.map((row) => ({ ...row, id: null })),
              )
                ? inserted
                : current,
            );
            bumpData();
          })
          .catch((error) => console.warn('[Voluma] falha ao gravar', item.exerciseName, error)),
      [sessionId, item.exerciseId, item.exerciseName],
    ),
  );

  // As series editadas com o exercicio ja concluido gravam por fora do
  // `useWriteBehind` (`scheduleRowCommit`), entao o Finalizar espera as duas
  // filas. Os refs deixam o cadastro estavel entre renders.
  const settleRef = useRef(settle);
  useEffect(() => {
    settleRef.current = settle;
  });
  
  const { registerSettle } = props;
  useEffect(() => {
    const settleAll = async () => {
      const rowWrites = [...rowTimers.current.entries()].map(([id, timer]) => {
        clearTimeout(timer);
        rowTimers.current.delete(id);
        const patch = pendingPatches.current.get(id);
        pendingPatches.current.delete(id);
        return patch ? commitRowRef.current(id, patch) : Promise.resolve();
      });
      await Promise.all([...rowWrites, settleRef.current()]);
    };
    registerSettle(item.exerciseId, settleAll);
    return () => {
      registerSettle(item.exerciseId, null);
    };
  }, [registerSettle, item.exerciseId]);

  /**
   * Marcar UMA serie.
   *
   * Dois caminhos de escrita, pela mesma razao de sempre (`useWriteBehind`
   * existe porque duas transacoes proximas colidiam):
   *
   * - A serie ja existe no banco (`id`): `updateSet` naquela linha, na hora.
   *   Marcar e confirmacao, e debounce aqui faria o usuario esperar para ver o
   *   volume mudar.
   * - A serie e sintetica (`id: null`, exercicio nunca tocado nesta sessao):
   *   a escrita adiada materializa o exercicio inteiro e devolve os ids.
   */
  const toggleSet = (index: number) => {
    const row = rows[index];
    if (!row) return;
    confirm();

    // No primeiro treino toda serie nasce em 0 kg: a proxima por fazer herda o
    // peso que acabou de ser usado, para nao digitar o mesmo numero quatro vezes.
    const heir = row.done
      ? -1
      : rows.findIndex((r, position) => position > index && !r.done && r.weightKg === 0);
    const inherits = heir >= 0 && row.weightKg > 0;

    const nextRows = rows.map((current, position) => {
      if (position === index) return { ...current, done: !current.done };
      if (inherits && position === heir) return { ...current, weightKg: row.weightKg };
      return current;
    });
    setRows(nextRows);

    if (row.id) {
      const timer = rowTimers.current.get(row.id);
      if (timer) clearTimeout(timer);
      rowTimers.current.delete(row.id);
      const merged = { ...pendingPatches.current.get(row.id), done: !row.done };
      pendingPatches.current.delete(row.id);
      void commitRowNow(row.id, merged);
      const heirId = inherits ? rows[heir].id : null;
      if (heirId) scheduleRowCommit(heirId, { weightKg: row.weightKg });
    } else {
      schedule({ rows: nextRows });
    }

    // A ultima serie: a tela rola ate o proximo exercicio. O card fecha pelo
    // efeito de `isCurrent`, quando a tela recalcula quem e a vez.
    if (allDone(nextRows)) onFinished(item.exerciseId);

    if (!row.done) {
      onSetDone(`Série ${index + 1} concluída`, () => undoSetRef.current(index));
    }
  };

  /**
   * Desmarca a serie pelo estado de AGORA, e nao pelo de quando o aviso abriu:
   * entre os dois a escrita volta do banco e troca os ids das linhas.
   */
  const undoSet = (index: number) => {
    if (!rows[index]?.done) return;
    toggleSet(index);
    setExpanded(true);
  };
  const undoSetRef = useRef(undoSet);
  useEffect(() => {
    undoSetRef.current = undoSet;
  });
  const lastDone = rows.reduce((last, row, index) => (row.done ? index : last), -1);

  // O chevron gira em vez de trocar de icone: diz que o cabecalho abre, e para
  // onde. Rotacao nao muda forma nem tamanho (§10), e `useFlag` ja passa pelo
  // portao de "reduzir movimento".
  const opened = useFlag(expanded);
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${opened.value * 90}deg` }],
  }));

  const updateRow = (index: number, patch: Partial<Pick<SetDraft, 'reps' | 'weightKg'>>) => {
    const row = rows[index];
    const patched = (list: SetDraft[]) =>
      list.map((r, i) => (i === index ? { ...r, ...patch } : r));
    setRows(patched);
    // Linha que existe no banco grava o ajuste, marcada ou nao: ela e a serie
    // que o usuario vai fazer, e o numero dela e dado, nao rascunho. A
    // sintetica espera a primeira marcacao, que materializa o exercicio e leva
    // `rows` junto — nada se perde.
    //
    // Menos quando essa marcacao ainda esta a caminho do banco: ela leva as
    // series de ANTES do ajuste, volta divergente, e o rascunho fica sem ids,
    // com o ajuste so na tela. O ajuste vai junto dela (`amend`).
    if (row?.id) scheduleRowCommit(row.id, patch);
    else amend({ rows: patched(rows) });
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    // O exercicio ja tem linha no banco: a serie nova nasce la tambem, nao
    // marcada. Sem nenhuma linha gravada, ela fica no rascunho ate a primeira
    // marcacao materializar o exercicio inteiro.
    const materialized = rows.some((row) => row.id);

    if (materialized) {
      addSet(sessionId, item.exerciseId, false)
        .then((created) => {
          setRows((current) => [...current, { ...created, done: false }]);
          bumpData();
        })
        .catch((error) =>
          console.warn('[Voluma] falha ao adicionar série', item.exerciseName, error),
        );
    } else {
      const added = (list: SetDraft[]): SetDraft[] => [
        ...list,
        {
          id: null,
          setIndex: list.length + 1,
          reps: last?.reps ?? 10,
          weightKg: last?.weightKg ?? 0,
          done: false,
        },
      ];
      setRows(added);
      amend({ rows: added(rows) }); // o mesmo caso do `updateRow`
    }
  };

  const removeRow = (index: number) => {
    if (rows.length <= 1) return; // sempre sobra pelo menos uma serie
    const row = rows[index];

    if (row.id) {
      const timer = rowTimers.current.get(row.id);
      if (timer) clearTimeout(timer);
      rowTimers.current.delete(row.id);
      pendingPatches.current.delete(row.id);
    }

    if (row.id) {
      confirm();
      removeSet(row.id)
        .then(bumpData)
        .catch((error) =>
          console.warn('[Voluma] falha ao remover série', item.exerciseName, error),
        );
    }

    const removed = (list: SetDraft[]) => list.filter((_, i) => i !== index);
    setRows(removed);
    if (!row.id) amend({ rows: removed(rows) }); // o mesmo caso do `updateRow`
  };

  const setsMotion = useListMotion();

  return (
    <Card resizes onLayout={(event) => onMeasure(item.exerciseId, event.nativeEvent.layout.height)}>
      <View style={[styles.itemHead, expanded && styles.itemHeadSpaced]}>
        {/* O cabecalho inteiro abre, nao so o nome — o alvo e a linha toda
            ate o ⋯. */}
        <Pressable
          style={styles.expandable}
          onPress={() => setExpanded((value) => !value)}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`${item.exerciseName}, ${expanded ? 'recolher' : 'ver'} séries`}
        >
          <View style={styles.itemText}>
            <Body numberOfLines={1}>{item.exerciseName}</Body>
            <Meta numberOfLines={1}>
              {setsLabel(rows, done)}
            </Meta>
          </View>
          <Animated.View style={chevronStyle}>
            <ChevronRightIcon size={16} color={colors.textSecondary} />
          </Animated.View>
        </Pressable>
        <ExerciseMenu
          {...props}
          extraActions={[
            ...(lastDone >= 0
              ? [
                  {
                    label: 'Desfazer última série',
                    detail: `a série ${lastDone + 1} volta a ficar por fazer`,
                    onPress: () => undoSet(lastDone),
                  },
                ]
              : []),
            ...(rows.length > 1
              ? [
                  {
                    label: 'Remover a última série',
                    detail: `o exercício fica com ${rows.length - 1}`,
                    // Pergunta so quando ha o que perder: serie marcada e carga
                    // levantada, e apagar mexe no volume do dia.
                    confirm: rows[rows.length - 1]?.done
                      ? {
                          title: 'Remover a última série?',
                          message: 'Ela já está marcada, então sai do volume de hoje.',
                          confirmLabel: 'Remover',
                        }
                      : undefined,
                    onPress: () => removeRow(rows.length - 1),
                  },
                ]
              : []),
          ]}
          beforeLeave={() => {
            discard();
            for (const timer of rowTimers.current.values()) clearTimeout(timer);
            rowTimers.current.clear();
            pendingPatches.current.clear();
          }}
        />
      </View>

      {expanded ? (
        <Animated.View {...setsMotion} style={styles.setsList}>
          {rows.map((row, index) => {
            const setRow = (
            <SetRow
              key={row.id ?? `draft-${index}`}
              index={index + 1}
              total={rows.length}
              reps={row.reps}
              weightKg={row.weightKg}
              done={row.done}
              mode={index === next ? 'hero' : 'row'}
              accent={isCurrent && index === next}
              onToggle={() => toggleSet(index)}
              onChangeReps={(reps) => updateRow(index, { reps })}
              onChangeWeight={(weightKg) => updateRow(index, { weightKg })}
            />
            );

            /* So a serie da vez do PRIMEIRO exercicio e alvo do tour: a dica
               aponta um lugar, nao seis. */
            return index === next && isCurrent ? (
              <TourTarget key={row.id ?? `draft-${index}`} id="session.next">
                {setRow}
              </TourTarget>
            ) : (
              setRow
            );
          })}

          <Pressable style={styles.addSet} onPress={addRow} accessibilityRole="button">
            <PlusIcon size={16} color={colors.textAux} />
            <Meta>Adicionar série</Meta>
          </Pressable>
        </Animated.View>
      ) : null}
    </Card>
  );
}

/**
 * O que a linha de baixo do card diz antes do resumo das series.
 *
 * Fechado, o card precisa dizer em que pe o exercicio esta sem abrir: "2 de 4
 * séries" e a informacao que o usuario busca de relance. So quando nada foi
 * marcado ainda a origem do numero (`SOURCE_LABEL`) importa — ali o que esta na
 * tela e previsao, nao registro.
 */
function setsLabel(rows: readonly SetDraft[], done: boolean): string {
  if (done) return 'pronto ✓';
  const doneSets = rows.filter((row) => row.done).length;
  if (doneSets === 0) return `${rows.length} ${rows.length === 1 ? 'série' : 'séries'}`;
  return `${doneSets} de ${rows.length} séries feitas`;
}

/** "5 km · 28 min" — o que a corrida do dia vale. */
function runSummary(targets: Targets): string {
  return `${formatDistance(targets.distanceKm)} km · ${formatDuration(targets.durationMin)}`;
}


/**
 * O que a tela mostra: o plano da semana daquela data, com o que ja foi
 * registrado por cima.
 *
 * A ordem importa. O plano vem de `targetsForWeek`, que ja resolve a cascata
 * (ajuste da semana → ultima vez treinado → semente); o que esta gravado NESTA
 * sessao ganha de todos eles, porque e o unico que descreve o dia em questao e
 * nao uma previsao dele.
 *
 * Exercicio registrado que nao esta mais na rotina continua aparecendo, no fim
 * da lista: tirar o movimento do dia nao pode sumir com o que ja foi levantado.
 */
async function loadSession(id: string) {
  const session = await getSession(id);
  if (!session) return { session: null } as const;

  const [sets, catalog, planned, routines] = await Promise.all([
    listSessionSets(id),
    listExercises(),
    session.routineId
      ? targetsForWeek(weekStartKey(fromDateKey(session.date)), session.routineId)
      : Promise.resolve<WeekExercise[]>([]),
    session.routineId ? listRoutines() : Promise.resolve([]),
  ]);
  const linked = routineLink(routines.find((routine) => routine.id === session.routineId));

  const buckets = groupSetsByExercise(sets);
  const recorded = recordedByExercise(buckets, catalog);
  const items: SessionExercise[] = [];

  // Pulados hoje saem da lista inteira — do plano e do que estava gravado.
  const skipped = new Set(session.skippedExerciseIds);

  for (const item of planned) {
    if (skipped.has(item.exerciseId)) continue;
    const entry = recorded.get(item.exerciseId) ?? null;
    // Numero gravado ganha do herdado mesmo desmarcado: e o ajuste que o
    // usuario fez neste dia, e perde-lo ao sair da tela seria pior que
    // mostra-lo sem contar no volume.
    const targets = entry?.targets ?? item.targets;
    items.push({
      id: item.id,
      exerciseId: item.exerciseId,
      exerciseName: item.exerciseName,
      exerciseKind: item.exerciseKind,
      targets,
      rows: rowsForExercise(buckets.get(item.exerciseId), targets, item.exerciseKind),
      done: entry?.done ?? false,
      source: entry
        ? 'edited'
        : item.source === 'plan' || item.source === 'preset'
          ? item.source
          : 'lastActual',
      routineExerciseId: item.id,
    });
  }

  const inPlan = new Set(planned.map((item) => item.exerciseId));
  for (const [exerciseId, entry] of recorded) {
    if (inPlan.has(exerciseId) || skipped.has(exerciseId)) continue;
    const exercise = catalog.find((candidate) => candidate.id === exerciseId);
    const exerciseKind = exercise?.kind ?? 'strength';
    items.push({
      id: exerciseId,
      exerciseId,
      exerciseName: exercise?.name ?? 'Exercício',
      exerciseKind,
      targets: entry.targets,
      rows: rowsForExercise(buckets.get(exerciseId), entry.targets, exerciseKind),
      done: entry.done,
      source: 'edited',
      routineExerciseId: null,
    });
  }

  // O nome do treino no HUD: o da rotina, ou o dia da semana quando ela nao
  // tem nome (rotina sem nome mostra o nome do dia em todo o app).
  const routineName = routines.find((routine) => routine.id === session.routineId)?.name.trim();
  const title = routineName || weekdayName(weekdayOf(fromDateKey(session.date)));

  const skippedItems = session.skippedExerciseIds.map((exerciseId) => ({
    id: exerciseId,
    name: catalog.find((candidate) => candidate.id === exerciseId)?.name ?? 'Exercício',
  }));

  return {
    session,
    title,
    skippedItems,
    items: applyOrder(items, session.exerciseOrder, exerciseKey),
    catalog,
    routineId: session.routineId,
    linked,
  };
}

/** A chave da ordem do treino: um exercicio aparece uma vez so por sessao. */
function exerciseKey(item: SessionExercise): string {
  return item.exerciseId;
}

/** O que ja existe no banco para um exercicio deste treino. */
type Recorded = { targets: Targets; done: boolean };

/**
 * As series de um treino, agrupadas por exercicio.
 *
 * Bucketizacao crua, sem colapsar nada — e a base tanto de `recordedByExercise`
 * (que resume o grupo num `Targets` so, para a cascata e para corrida) quanto
 * de `rowsForExercise` (que precisa das linhas cruas, uma por serie, para o
 * editor por serie de musculacao).
 */
function groupSetsByExercise(sets: readonly SessionSet[]): Map<string, SessionSet[]> {
  const buckets = new Map<string, SessionSet[]>();
  for (const set of sets) {
    const bucket = buckets.get(set.exerciseId);
    if (bucket) bucket.push(set);
    else buckets.set(set.exerciseId, [set]);
  }
  return buckets;
}

/**
 * Os numeros ja gravados, um por exercicio, marcados ou nao.
 *
 * Olha tambem as linhas com `done = 0`, ao contrario do resto do app: elas sao
 * exatamente as series que faltam fazer, e a tela precisa mostrar o numero
 * delas. Quem filtra por `done` e o volume, nao esta leitura.
 *
 * A derivacao dos numeros reusa as duas regras do resto do app: corrida soma as
 * linhas, carga pega a ultima serie e conta quantas foram. As duas exigem
 * `done`, por isso o `done: true` forcado abaixo — aqui a pergunta e "que
 * numeros sao esses", nao "isso foi levantado". O `done` de verdade do grupo
 * (usado pela caixa) vem de `bucket.some`, nao do forcado.
 */
function recordedByExercise(
  buckets: Map<string, SessionSet[]>,
  catalog: readonly { id: string; kind: ExerciseKind }[],
): Map<string, Recorded> {
  const kinds = new Map(catalog.map((exercise) => [exercise.id, exercise.kind]));

  const result = new Map<string, Recorded>();
  for (const [exerciseId, bucket] of buckets) {
    const targets =
      kinds.get(exerciseId) === 'run'
        ? runTargetsFromSets(bucket.map((set) => ({ ...set, done: true })))
        : targetsFromSets(
            bucket.map((set) => ({
              setIndex: set.setIndex,
              reps: set.reps,
              weightKg: set.weightKg,
            })),
          );
    // Concluido = TODA serie marcada. Era `some`, de quando a caixa era do
    // exercicio inteiro e as linhas nasciam todas com o mesmo `done`; com
    // marcacao por serie, `some` diria "concluido" com uma de quatro feitas.
    if (targets) {
      result.set(exerciseId, { targets, done: bucket.every((set) => set.done) });
    }
  }
  return result;
}

/**
 * As linhas do editor por serie de UM exercicio de musculacao — vazio na
 * corrida, que nao usa este editor.
 *
 * Com serie gravada nesta sessao, sao as linhas reais (`id` preenchido),
 * ordenadas por `setIndex` — inclusive as com `done = 0`, pela mesma razao de
 * `recordedByExercise`: e o exercicio ajustado e ainda nao marcado.
 *
 * Sem nada gravado (exercicio nunca tocado nesta sessao), sintetiza
 * `targets.sets` linhas virtuais (`id: null`) a partir do plano — a tela ainda
 * assim precisa mostrar series editaveis antes da primeira escrita.
 */
function rowsForExercise(
  bucket: SessionSet[] | undefined,
  targets: Targets,
  kind: ExerciseKind,
): SetDraft[] {
  if (kind === 'run') return [];

  if (bucket && bucket.length > 0) {
    return [...bucket]
      .sort((a, b) => a.setIndex - b.setIndex)
      .map((set) => ({
        id: set.id,
        setIndex: set.setIndex,
        reps: set.reps,
        weightKg: set.weightKg,
        // O banco sempre guardou `done` por linha; era a leitura que o
        // colapsava num unico estado por exercicio.
        done: set.done,
      }));
  }

  return Array.from({ length: Math.max(0, Math.floor(targets.sets)) }, (_, index) => ({
    id: null,
    setIndex: index + 1,
    reps: targets.reps,
    weightKg: targets.weightKg,
    done: false,
  }));
}

const styles = StyleSheet.create({
  // Estica igual ao que o `Reveal` embrulha — sem isto o scroll fica sem altura.
  reveal: { flex: 1 },
  list: {
    paddingHorizontal: layout.screen,
    gap: layout.cardGap,
  },
  itemHead: {
    flexDirection: 'row',
    // Centralizado, nao alinhado ao topo: a caixa e um alvo de toque e precisa
    // ficar no eixo do bloco de texto, nao pendurada na primeira linha dele.
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  /** So quando algo vem depois — o editor de corrida (sempre) ou a lista de
   *  series (so expandida). Colapsado, o card nao pode sobrar respiro embaixo
   *  do nome sem nada la para justifica-lo. */
  itemHeadSpaced: {
    marginBottom: spacing.md,
  },
  itemText: {
    flex: 1,
  },
  expandable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // Faixa opaca: sem ela o botao flutuava por cima dos cards, e os dois se
  // misturavam.
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: spacing.md,
    paddingHorizontal: layout.screen,
    backgroundColor: theme.background,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.outlineVariant,
  },
  more: {
    // Alvo visual pequeno, alvo de toque grande (hitSlop): o ⋯ nao pode
    // disputar largura com o nome do exercicio.
    paddingVertical: spacing.xs,
    paddingLeft: spacing.xs,
  },
  setsList: {
    marginTop: spacing.md,
  },
  addSet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: layout.touch,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  skippedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.md,
  },
  skippedName: {
    flex: 1,
  },
  addExercise: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderStyle: 'dashed',
  },
  addExerciseText: {
    flex: 1,
  },
});
