import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { adoptPresetsForDays, createPushPullLegs, startEmpty } from '@/db/onboarding';
import { listLocalPresets } from '@/db/repo';
import { DEFAULT_TRAINING_DAYS, assignCycle, assignPresetCycle } from '@/domain/templates';
import type { GymPreset, Weekday } from '@/domain/types';
import { weekdayName } from '@/domain/week';
import { bumpData, useQuery } from '@/store/data';
import { FLAG_SUGGESTED_WORKOUTS, useFlag } from '@/store/flags';
import { useOnboarding } from '@/store/onboarding';
import { colors, fontSize, fonts, radius, spacing, surfaces } from '@/theme/tokens';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { confirm } from '@/ui/haptics';
import { PressableSurface } from '@/ui/PressableSurface';
import { Reveal } from '@/ui/Reveal';
import { goBackOr } from '@/ui/navigation';
import { BarsMark, FieldCover, IGNITION, Staged } from '@/ui/onboarding/Ignition';
import { LearnVolume, type VolumeDraft } from '@/ui/onboarding/LearnVolume';
import { Header, Screen } from '@/ui/Screen';
import { Body, Label, Meta, Mono } from '@/ui/Text';
import { APP_NAME, GYM } from '@/world';

type Start = 'ppl' | 'presets' | 'empty';

/**
 * Onboarding: o app liga, ensina a metrica fazendo, explica as abas e monta o
 * plano.
 *
 * 0. Abertura — o campo de luz acende, as sete barras do icone se desenham,
 *    "Voluma" surge. A unica entrada de cinema do app (excecao do §10).
 * 1. Aprende fazendo — o usuario monta o volume do ultimo supino.
 * 2. Como funciona — Plano, Hoje, Historico.
 * 3. Como quer comecar — Push/Pull/Legs ou do zero.
 * 4. (PPL) Quais dias.
 *
 * Existe porque a primeira abertura caia numa home com um plano que ninguem
 * escolheu, e nada dizia que o treino se monta em Plano, se registra em Hoje e
 * se compara em Historico.
 *
 * Um accent por tela: o botao de avancar — exceto na abertura, em que o accent
 * e a barra de hoje e o botao e vidro. A opcao marcada e o dia escolhido usam
 * superficie clara, nunca laranja.
 *
 * `?replay=1` (Perfil → "Como o Voluma funciona") mostra as tres primeiras
 * telas e volta; nao grava nada.
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const replay = useLocalSearchParams<{ replay?: string }>().replay === '1';

  const [step, setStep] = useState(0);
  const [start, setStart] = useState<Start | null>('ppl');
  const [days, setDays] = useState<Weekday[]>([...DEFAULT_TRAINING_DAYS]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [example, setExample] = useState<VolumeDraft>({ sets: 3, reps: 10, weightKg: 40 });

  // Consulta viva, e nao uma leitura na montagem: numa instalacao nova o cache
  // de fichas ainda esta vazio quando esta tela abre, e o `pullPresets` do boot
  // avisa com `bumpData` quando elas chegam. O mesmo vale para a flag.
  const suggestedOn = useFlag(FLAG_SUGGESTED_WORKOUTS);
  const { data: cachedPresets } = useQuery(useCallback(() => listLocalPresets(GYM), []));
  const presets: GymPreset[] = suggestedOn ? (cachedPresets ?? []) : [];

  // Decidido na montagem, nao a cada render: `complete()` vira o status para
  // `done` enquanto esta tela ainda esta aberta, e o redirect abaixo nao pode
  // disparar no meio do proprio fim do onboarding.
  const [firstRun] = useState(() => useOnboarding.getState().status === 'needed');

  // Quantas telas o usuario vai ver, para os pontos de progresso nao mentirem:
  // "do zero" pula a escolha de dias, e a revisao so tem as duas primeiras.
  const total = replay ? 3 : start === 'empty' ? 4 : 5;

  const finish = async (choice: Start) => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      if (choice === 'ppl') {
        await createPushPullLegs(days);
      } else if (choice === 'presets') {
        await adoptPresetsForDays(days, presets);
      } else {
        await startEmpty();
      }
      confirm();
      bumpData();
      useOnboarding.getState().complete();
      // PPL e fichas tem treino montado: cai em Hoje. Do zero, a semana esta
      // vazia, e o proximo passo e o Plano.
      // `saving` fica true: a tela esta saindo, e o botao voltando a "Criar
      // plano" durante a transicao so convidaria um segundo toque.
      router.replace(choice === 'empty' ? '/plan' : '/');
    } catch (reason) {
      console.warn('[Voluma] falha ao montar o plano', reason);
      setFailed(true);
      setSaving(false);
    }
  };

  /**
   * O voltar do Android (botao ou gesto) anda um passo, como o ‹ da tela.
   *
   * Os passos sao estado interno, nao rotas, entao o voltar do sistema agia na
   * navegacao inteira: na revisao pelo Perfil fechava tudo de uma vez, e na
   * primeira abertura — em que o onboarding e a unica tela da pilha — mandava
   * o app para segundo plano no meio da escolha. No passo 0 da primeira
   * abertura o gesto e engolido (`true`): so o botao decide quando ela termina.
   */
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step > 0) {
        setStep(step - 1);
        return true;
      }
      // Na revisao, sair e legitimo: o Perfil esta atras.
      return !replay;
    });
    return () => subscription.remove();
  }, [step, replay]);

  const toggleDay = (weekday: Weekday) =>
    setDays((current) =>
      current.includes(weekday) ? current.filter((day) => day !== weekday) : [...current, weekday],
    );

  const footer = (() => {
    switch (step) {
      case 0:
        // Botao principal (linguagem Blink): e o unico passo da tela.
        return <Button variant="primary" label="Começar" onPress={() => setStep(1)} />;
      case 1:
        return <Button variant="primary" label="Continuar" onPress={() => setStep(2)} />;
      case 2:
        return replay ? (
          <Button variant="primary" label="Entendi" onPress={() => goBackOr(router, '/profile')} />
        ) : (
          <Button variant="primary" label="Continuar" onPress={() => setStep(3)} />
        );
      case 3:
        return (
          <Button
            variant="primary"
            label={saving ? 'Preparando…' : 'Continuar'}
            // Fichas escolhidas e depois sumidas (flag desligada, cache trocado)
            // nao podem levar a um plano vazio.
            disabled={start == null || saving || (start === 'presets' && presets.length === 0)}
            onPress={() => (start === 'empty' ? void finish('empty') : setStep(4))}
          />
        );
      default:
        return (
          <Button
            variant="primary"
            label={
              saving
                ? 'Criando plano…'
                : `Criar plano · ${days.length} ${days.length === 1 ? 'dia' : 'dias'}`
            }
            disabled={days.length === 0 || saving}
            onPress={() => void finish(start ?? 'ppl')}
          />
        );
    }
  })();

  // Montar plano e so para a primeira abertura. Quem ja tem plano e chega aqui
  // (link, rota digitada) vai para a home; a explicacao continua em `?replay=1`.
  if (!replay && !firstRun) return <Redirect href="/" />;

  return (
    <Screen
      overlay={
        step === 0 ? (
          // Na abertura o botao so aparece depois que o app terminou de ligar.
          <Staged
            delay={IGNITION.footer.delay}
            duration={IGNITION.footer.duration}
            style={[styles.footer, { paddingBottom: insets.bottom + spacing.xl }]}
          >
            <Progress step={step} total={total} />
            {footer}
          </Staged>
        ) : (
          <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.xl }]}>
            <Progress step={step} total={total} />
            {failed ? <Meta>Não foi possível montar o plano. Tente de novo.</Meta> : null}
            {footer}
          </View>
        )
      }
    >
      {/* A cortina sobre o campo de luz so existe na abertura. Nas outras
          telas o campo ja esta aceso e fica. */}
      {step === 0 ? <FieldCover /> : null}

      {/* Voltar so a partir da segunda tela: a primeira nao tem de onde vir. Na
          revisao, a primeira tela fecha. */}
      <Header
        title=""
        back={step > 0 || replay}
        onBack={() => (step > 0 ? setStep(step - 1) : goBackOr(router, '/profile'))}
      />

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 160 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* A `key` remonta o `Reveal` a cada passo: o conteudo novo acende, sem
            deslizar — §10, entrar e sair do layout por opacidade. */}
        <Reveal key={step}>
          {step === 0 ? <Welcome /> : null}
          {step === 1 ? <LearnVolume value={example} onChange={setExample} /> : null}
          {step === 2 ? <HowItWorks /> : null}
          {step === 3 ? (
            <ChooseStart value={start} onChange={setStart} presets={presets} />
          ) : null}
          {step === 4 ? (
            <ChooseDays
              days={days}
              onToggle={toggleDay}
              start={start}
              presets={presets}
            />
          ) : null}
        </Reveal>
      </ScrollView>
    </Screen>
  );
}

function Welcome() {
  return (
    <View style={styles.welcome}>
      <BarsMark />
      <Staged delay={IGNITION.wordmark.delay} duration={IGNITION.wordmark.duration}>
        <Mono style={styles.wordmark} numberOfLines={1} adjustsFontSizeToFit>
          {APP_NAME}
        </Mono>
      </Staged>
      <Staged delay={IGNITION.tagline.delay} duration={IGNITION.tagline.duration}>
        <Body style={styles.lead}>Anote seu treino e veja sua evolução.</Body>
      </Staged>
    </View>
  );
}

const HOW_IT_WORKS = [
  { title: 'Plano', text: 'O que você faz em cada dia da semana. Monta uma vez, vale toda semana.' },
  { title: 'Hoje', text: 'Abra o treino, ajuste o peso e marque cada série. O app soma tudo sozinho.' },
  { title: 'Histórico', text: 'Cada treino finalizado é comparado com o mesmo dia da semana anterior.' },
] as const;

function HowItWorks() {
  return (
    <View style={styles.section}>
      <Body style={styles.heading}>Como funciona</Body>
      <Card>
        {HOW_IT_WORKS.map((item, index) => (
          <View key={item.title} style={[styles.stepRow, index > 0 && styles.divided]}>
            <Mono style={styles.stepNumber}>{index + 1}</Mono>
            <View style={styles.stepText}>
              <Body>{item.title}</Body>
              <Meta>{item.text}</Meta>
            </View>
          </View>
        ))}
      </Card>
    </View>
  );
}

function ChooseStart({
  value,
  onChange,
  presets,
}: {
  value: Start | null;
  onChange: (next: Start) => void;
  presets: GymPreset[];
}) {
  const options: { value: Start; title: string; text: string }[] = [
    {
      value: 'ppl',
      title: 'Treino pronto (Push / Pull / Legs)',
      text: 'Um dia para empurrar, um para puxar e um para pernas. 5 exercícios por dia. Você só escolhe os dias.',
    },
    ...(presets.length > 0
      ? [
          {
            value: 'presets' as const,
            title: 'Fichas da academia',
            text: 'Treinos sugeridos pelos instrutores, prontos e vinculados para a sua semana.',
          },
        ]
      : []),
    {
      value: 'empty',
      title: 'Montar do zero',
      text: 'A semana começa vazia e você escolhe cada exercício.',
    },
  ];

  return (
    <View style={styles.section}>
      <Body style={styles.heading}>Como quer começar?</Body>
      <Meta>Se não souber, fique com o treino pronto. Dá para mudar tudo depois.</Meta>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableSurface
            key={option.value}
            feedback="card"
            borderRadius={radius.card}
            onPress={() => onChange(option.value)}
            style={[styles.option, selected && styles.optionSelected]}
            accessibilityLabel={option.title}
          >
            <View style={styles.optionHead}>
              <Body>{option.title}</Body>
              {/* A marca e borda e preenchimento, nunca cor: o accent da tela e do botao. */}
              <View style={[styles.radio, selected && styles.radioSelected]} />
            </View>
            <Meta>{option.text}</Meta>
          </PressableSurface>
        );
      })}
    </View>
  );
}

function ChooseDays({
  days,
  onToggle,
  start,
  presets,
}: {
  days: Weekday[];
  onToggle: (weekday: Weekday) => void;
  start: Start | null;
  presets: GymPreset[];
}) {
  const isPresets = start === 'presets';
  const plan = isPresets
    ? assignPresetCycle(days, presets).map((item) => ({
        weekday: item.weekday,
        name: item.preset.name,
      }))
    : assignCycle(days).map((item) => ({
        weekday: item.weekday,
        name: item.day.name,
      }));
  // Segunda primeiro, como o ciclo e distribuido — ver `assignCycle`.
  const order: Weekday[] = [1, 2, 3, 4, 5, 6, 0];

  return (
    <View style={styles.section}>
      <Body style={styles.heading}>Quais dias você treina?</Body>
      <Meta>
        {isPresets
          ? 'As fichas sugeridas seguem a ordem dos dias marcados.'
          : 'Push é empurrar, Pull é puxar e Legs é pernas. O app distribui nos dias marcados.'}
      </Meta>

      <View style={styles.days}>
        {order.map((weekday) => {
          const selected = days.includes(weekday);
          return (
            <PressableSurface
              key={weekday}
              feedback="none"
              onPress={() => onToggle(weekday)}
              style={styles.dayCell}
              accessibilityLabel={`${weekdayName(weekday)}${selected ? ', marcado' : ''}`}
            >
              <View style={[styles.day, selected && styles.daySelected]}>
                <Label style={selected ? styles.dayLabelSelected : undefined}>
                  {weekdayName(weekday).slice(0, 3)}
                </Label>
              </View>
            </PressableSurface>
          );
        })}
      </View>

      {plan.length > 0 ? (
        <Card>
          {plan.map(({ weekday, name }, index) => (
            <View key={weekday} style={[styles.planRow, index > 0 && styles.divided]}>
              <Body style={styles.planDay}>{weekdayName(weekday)}</Body>
              <Meta numberOfLines={1} style={styles.planName}>
                {name}
              </Meta>
            </View>
          ))}
        </Card>
      ) : (
        <Meta style={styles.none}>Marque pelo menos um dia.</Meta>
      )}
    </View>
  );
}

/** Pontos de progresso: o passo atual aceso, os outros apagados. Mesma forma, sem animar tamanho. */
function Progress({ step, total }: { step: number; total: number }) {
  return (
    <View style={styles.progress} accessibilityLabel={`Passo ${step + 1} de ${total}`}>
      {Array.from({ length: total }, (_, index) => (
        <View key={index} style={[styles.dot, index === step && styles.dotActive]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.xl,
  },
  footer: {
    position: 'absolute',
    left: spacing.xl,
    right: spacing.xl,
    bottom: 0,
    gap: spacing.lg,
  },
  welcome: {
    paddingTop: spacing.xxxl * 2,
    gap: spacing.xl,
  },
  wordmark: {
    fontFamily: fonts.monoLight,
    fontSize: fontSize.numberHero,
    color: colors.textPrimary,
  },
  lead: {
    fontSize: fontSize.title,
  },
  section: {
    gap: spacing.md,
  },
  heading: {
    fontSize: fontSize.title,
    marginBottom: spacing.xs,
  },
  stepRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  divided: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  stepNumber: {
    fontFamily: fonts.monoLight,
    fontSize: fontSize.numberLine,
    color: colors.textSecondary,
    width: 20,
  },
  stepText: {
    flex: 1,
    gap: 2,
  },
  option: {
    padding: spacing.xl,
    borderRadius: radius.card,
    backgroundColor: surfaces.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: spacing.xs,
    overflow: 'hidden',
  },
  optionSelected: {
    backgroundColor: surfaces.raised,
    borderColor: colors.borderStrong,
  },
  optionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  /** Celula marcavel e quadrado de cantos arredondados (§6), mesmo aqui. */
  radio: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
  },
  radioSelected: {
    backgroundColor: colors.textPrimary,
    borderColor: colors.textPrimary,
  },
  days: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  dayCell: {
    alignItems: 'center',
  },
  day: {
    width: 44,
    height: 44,
    borderRadius: radius.square,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  daySelected: {
    backgroundColor: colors.textPrimary,
    borderColor: colors.textPrimary,
  },
  dayLabelSelected: {
    color: colors.bg,
  },
  planRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  planDay: {
    width: 80,
  },
  planName: {
    flex: 1,
  },
  none: {
    paddingTop: spacing.md,
  },
  progress: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 2,
    backgroundColor: colors.dotEmpty,
  },
  dotActive: {
    backgroundColor: colors.dotFilled,
  },
});
