import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  distanceByDate,
  exerciseProgress,
  getOrCreateSessionForDate,
  listBodyWeightLogsSince,
  listExerciseRecords,
  progressCandidates,
  volumeByDate,
  volumeByMuscleGroup,
  type ExerciseRecord,
  type ProgressCandidate,
} from '@/db/repo';
import { dailyBodyWeight } from '@/domain/bodyweight';
import { formatDistance } from '@/domain/run';
import {
  closedWeeksAverage,
  formatVolume,
  formatWeight,
  volumeByWeek,
  type WeekVolume,
} from '@/domain/volume';
import { addWeeks, fromDateKey, lastNDays, toDateKey, weekStartKey } from '@/domain/week';
import { bumpData, useQuery } from '@/store/data';
import { colors, fontSize, spacing, theme } from '@/theme/tokens';
import { Card } from '@/ui/Card';
import { monthTicks, weekMonthKey } from '@/ui/charts/axis';
import { BarChart } from '@/ui/charts/BarChart';
import { HBarList } from '@/ui/charts/HBarList';
import { LineChart } from '@/ui/charts/LineChart';
import { signedDelta } from '@/ui/charts/scale';
import { Chip } from '@/ui/Chip';
import { EmptyState } from '@/ui/EmptyState';
import { BarbellIcon, BodyIcon, ChevronRightIcon, RunIcon, TrendIcon, TrophyIcon } from '@/ui/icons';
import { LoadError } from '@/ui/LoadError';
import { useListMotion } from '@/ui/motion';
import { PressableSurface } from '@/ui/PressableSurface';
import { shortDate } from '@/ui/relative';
import { StatNumber } from '@/ui/StatNumber';
import { useTabBarClearance } from '@/ui/tabBar';
import { Body, Label, Meta, Mono } from '@/ui/Text';

/**
 * A janela dos graficos de evolucao (volume por semana, progressao, peso).
 *
 * Doze semanas e o horizonte de um ciclo de treino: longo o bastante para uma
 * progressao de carga aparecer, curto o bastante para cada ponto ter espaco.
 */
const WEEKS = 12;

/** A janela dos grupos musculares: o "mes" de treino, contado a partir de hoje. */
const GROUP_DAYS = 30;

/**
 * Numeros do historico — o painel "Números" da aba Histórico.
 *
 * Todo dado aqui e seu, e por isso veste o seu laranja, com glow — a mesma cor
 * que voce tem nos graficos da aba Amigos. So a moldura (grade, escala, meses)
 * fica em cinza. Os recordes sao tabela, nao grafico, e ficam em branco.
 *
 * Cada grafico tem a forma mais obvia para o seu dado: barra para quantidade
 * (`BarChart`), linha para evolucao (`LineChart`), barra horizontal para partes
 * de um todo (`HBarList`). Todos com escala de numeros redondos do lado e o
 * nome dos meses embaixo — nenhum precisa de legenda explicando a leitura.
 *
 * A distancia dos ultimos 7 dias veio da home, que passou a ter um trabalho so
 * (comecar o treino de hoje).
 */
export function StatsPanel() {
  const clearance = useTabBarClearance();
  const { width } = useWindowDimensions();

  const router = useRouter();
  // O periodo em leitura no grafico de peso (ver `useScrub`); null e o padrao,
  // a pesagem mais recente. Cada card com grafico guarda a sua.
  const [weightSelected, setWeightSelected] = useState<number | null>(null);
  const { data, error, reload } = useQuery(
    useCallback(async () => {
      const now = new Date();
      const todayKey = toDateKey(now);
      const weekKeys = new Set(lastNDays(now, 7));
      const since = addWeeks(weekStartKey(now), -(WEEKS - 1));
      const [volumes, records, logs, distances, groups, candidates] = await Promise.all([
        volumeByDate(since, todayKey),
        listExerciseRecords(),
        // Por data, e nao por quantidade: o limite de 84 registros cortava o
        // grafico em 42 dias para quem pesa de manha e a noite.
        listBodyWeightLogsSince(since),
        distanceByDate(since, todayKey),
        volumeByMuscleGroup(lastNDays(now, GROUP_DAYS)[0], todayKey),
        progressCandidates(since),
      ]);
      // Arredonda a duas casas, as do `formatDistance`: somar 0,1 sete vezes rende
      // 0,7000000000000001, e com uma casa 5,25 km aparecia como 5,3.
      let weekDistance = 0;
      for (const [key, km] of distances) if (weekKeys.has(key)) weekDistance += km;
      weekDistance = Math.round(weekDistance * 100) / 100;
      // Quem nao corre nao precisa de um card dizendo "0 km" toda semana: ele so
      // aparece se houve distancia em algum treino da janela.
      const runs = [...distances.values()].some((km) => km > 0);
      return {
        weeks: volumeByWeek(volumes, now, WEEKS),
        records,
        weights: dailyBodyWeight(logs, since),
        weekDistance,
        runs,
        groups,
        candidates,
        since,
      };
    }, []),
  );

  if (error) return <LoadError error={error} onRetry={reload} />;
  // Nada ate a primeira consulta voltar, que no SQLite e questao de
  // milissegundos. Desenhar os cards com listas vazias enquanto isso piscava
  // os "Nenhum treino..." e um "0 kg" antes dos numeros de verdade. Nas
  // recargas o dado anterior fica na tela (ver `useQuery`).
  if (!data) return null;

  const chartWidth = width - spacing.xl * 4;
  const { weights, groups } = data;
  const weightIndex = inRange(weightSelected, weights.length);
  const shownWeight = weights[weightIndex ?? weights.length - 1];

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: clearance }]}
      showsVerticalScrollIndicator={false}
    >
      <VolumeCard weeks={data.weeks} width={chartWidth} />

      <ProgressCard candidates={data.candidates} since={data.since} width={chartWidth} />

      <Card>
        <CardTitle icon={<BarbellIcon size={18} color={theme.onSurfaceVariant} />}>{`Volume por grupo · últimos ${GROUP_DAYS} dias`}</CardTitle>
        <HBarList
          width={chartWidth}
          rows={groups.map((group) => ({
            key: group.group,
            label: group.group,
            value: group.volume,
            text: `${formatVolume(group.volume)} kg`,
          }))}
        />
        {groups.length === 0 ? (
          <Meta style={styles.empty}>{`Nenhum treino com carga nos últimos ${GROUP_DAYS} dias.`}</Meta>
        ) : null}
      </Card>

      <Card>
        <CardTitle icon={<BodyIcon size={18} color={theme.onSurfaceVariant} />}>Peso corporal</CardTitle>
        {shownWeight ? (
          <View style={styles.chartHead}>
            <StatNumber
              value={formatWeight(shownWeight.weightKg)}
              unit="kg"
              size={fontSize.numberDisplay}
            />
            <Meta>
              {weights.length > 1 && weightIndex === null
                ? `${signedDelta(shownWeight.weightKg - weights[0].weightKg, formatWeight)} kg em ${WEEKS} sem`
                : shortDate(fromDateKey(shownWeight.date))}
            </Meta>
          </View>
        ) : null}
        {weights.length > 1 ? (
          <LineChart
            values={weights.map((point) => point.weightKg)}
            width={chartWidth}
            selected={weightIndex}
            onSelect={setWeightSelected}
            formatTick={formatWeight}
            months={monthTicks(weights.map((point) => point.date))}
            cursorLabel={(index) => shortDate(fromDateKey(weights[index].date))}
            accessibilityLabel="Peso corporal"
            describe={(index) =>
              `${shortDate(fromDateKey(weights[index].date))}, ${formatWeight(weights[index].weightKg)} kg`
            }
          />
        ) : null}
        {weights.length === 0 ? (
          <Meta style={styles.empty}>{`Nenhuma pesagem nas últimas ${WEEKS} semanas.`}</Meta>
        ) : null}
      </Card>

      <RecordsCard
        records={data.records}
        onStart={async () => {
          const session = await getOrCreateSessionForDate(new Date());
          bumpData();
          router.push(`/session/${session.id}`);
        }}
      />

      {/* Km e kg nao somam: distancia tem card proprio, nunca um total misturado. */}
      {/* `resizes` tambem anima a posicao: quando os recordes abrem, este card
          desce junto, em vez de pular. */}
      {data.runs ? (
        <Card resizes>
          <CardTitle icon={<RunIcon size={18} color={theme.onSurfaceVariant} />}>Distância</CardTitle>
          <View style={styles.chartHead}>
            <StatNumber
              value={formatDistance(data.weekDistance)}
              unit="km"
              size={fontSize.numberDisplay}
            />
            <Meta>últimos 7 dias</Meta>
          </View>
        </Card>
      ) : null}
    </ScrollView>
  );
}

/** A leitura so vale enquanto aponta para um periodo que ainda existe. */
function inRange(index: number | null, length: number): number | null {
  return index !== null && index < length ? index : null;
}

/** "esta semana" ou "semana de 8 set". */
function weekName(weekStart: string, isCurrent: boolean): string {
  return isCurrent ? 'esta semana' : `semana de ${shortDate(fromDateKey(weekStart))}`;
}

/** Cabe "167,5" e "2010" em mono com folga. */
const RECORD_COLUMN_WIDTH = 60;
/**
 * O grafico do card de abertura e mais alto que os outros: e o numero e o
 * grafico que a tela existe para mostrar (§4, tamanho conforme a importancia).
 */
const HERO_CHART_HEIGHT = 160;

/** A escala do volume: "10k" cabe na coluna, "10000" encosta nas barras. */
function volumeTick(kg: number): string {
  if (kg < 1000) return formatVolume(kg);
  return `${formatWeight(Math.round(kg / 100) / 10)}k`;
}

/**
 * O volume das ultimas semanas, com os treinos dentro — o card que abre o
 * painel.
 *
 * Uma barra por semana, a semana atual com glow forte. Antes cada barra era
 * uma pilha de blocos, um por treino, que precisava de legenda para ser lida;
 * agora a altura e o volume e so. Quantos treinos a semana teve aparece no
 * cabecalho quando o dedo le a barra.
 *
 * O numero grande e a media por semana, a mesma da linha tracejada. Mostrar a
 * semana atual abria o painel num "0 kg" gigante sempre que ela ainda nao tinha
 * treino. A semana atual, e qualquer outra, fica a um toque: tocar numa coluna
 * poe o total dela no lugar da media (ver `useScrub`).
 */
function VolumeCard({ weeks, width }: { weeks: readonly WeekVolume[]; width: number }) {
  const [selected, setSelected] = useState<number | null>(null);

  const totals = useMemo(() => weeks.map((week) => week.volume), [weeks]);
  const average = closedWeeksAverage(totals);
  const index = inRange(selected, weeks.length);
  const name = (at: number) => weekName(weeks[at].weekStart, at === weeks.length - 1);
  const readout = volumeReadout(weeks, average, index, name);

  const months = useMemo(() => {
    const today = toDateKey(new Date());
    return monthTicks(weeks.map((week) => weekMonthKey(week.weekStart, today)));
  }, [weeks]);
  const empty = totals.every((total) => total === 0);

  return (
    <Card>
      <CardTitle icon={<BarbellIcon size={18} color={theme.onSurfaceVariant} />}>Volume</CardTitle>

      <View style={styles.chartHead}>
        <StatNumber value={formatVolume(readout.value)} unit="kg" size={fontSize.numberHero} />
        <Meta>{readout.meta}</Meta>
      </View>

      {empty ? (
        <Meta>{`Nenhum treino com carga nas últimas ${WEEKS} semanas.`}</Meta>
      ) : (
        <BarChart
          values={totals}
          width={width}
          height={HERO_CHART_HEIGHT}
          selected={index}
          onSelect={setSelected}
          highlight={weeks.length - 1}
          reference={average}
          referenceLabel="média"
          formatTick={volumeTick}
          months={months}
          cursorLabel={name}
          accessibilityLabel="Volume por semana"
          describe={(at) =>
            `${name(at)}, ${formatVolume(totals[at])} kg, ${workoutCount(weeks[at].workouts.length)}`
          }
        />
      )}
    </Card>
  );
}

/**
 * O que o cabecalho do volume mostra: a semana em leitura, se houver; senao a
 * media; e, sem semana fechada para fazer media (conta nova), a atual.
 */
function volumeReadout(
  weeks: readonly WeekVolume[],
  average: number | null,
  index: number | null,
  name: (at: number) => string,
): { value: number; meta: string } {
  if (index !== null) {
    const week = weeks[index];
    return { value: week.volume, meta: `${name(index)} · ${workoutCount(week.workouts.length)}` };
  }
  if (average !== null) return { value: average, meta: 'média por semana' };
  const current = weeks[weeks.length - 1];
  if (!current) return { value: 0, meta: '' };
  return {
    value: current.volume,
    meta: `${name(weeks.length - 1)} · ${workoutCount(current.workouts.length)}`,
  };
}

/** "1 treino", "4 treinos", "nenhum treino". */
function workoutCount(count: number): string {
  if (count === 0) return 'nenhum treino';
  return count === 1 ? '1 treino' : `${count} treinos`;
}

/** Quantos recordes o card mostra fechado. */
const RECORDS_COLLAPSED = 5;

/**
 * O recorde de cada movimento: a maior carga e a melhor serie (repeticoes x
 * carga), em colunas nomeadas — dois numeros lado a lado sem nome eram uma
 * adivinhacao.
 *
 * Fechado, mostra os cinco mais pesados; o resto abre ali mesmo. Antes eram dez
 * fixos, cortados sem aviso: longo demais para ler de relance (a tela virava
 * planilha, §4) e curto demais para achar o decimo primeiro.
 */
function RecordsCard({
  records,
  onStart,
}: {
  records: readonly ExerciseRecord[];
  onStart: () => void;
}) {
  const [open, setOpen] = useState(false);
  const listMotion = useListMotion();
  const extra = records.length - RECORDS_COLLAPSED;

  return (
    <Card resizes>
      <View style={styles.recordsHead}>
        <View style={styles.recordsTitle}><CardTitle icon={<TrophyIcon size={18} color={theme.onSurfaceVariant} />}>Recordes por movimento</CardTitle></View>
        {records.length > 0 ? (
          <>
            <Label style={styles.recordColumn}>carga</Label>
            <Label style={styles.recordColumn}>série</Label>
          </>
        ) : null}
      </View>

      {records.slice(0, RECORDS_COLLAPSED).map((record) => (
        <RecordRow key={record.exerciseId} record={record} />
      ))}
      {open ? (
        <Animated.View {...listMotion}>
          {records.slice(RECORDS_COLLAPSED).map((record) => (
            <RecordRow key={record.exerciseId} record={record} />
          ))}
        </Animated.View>
      ) : null}

      {extra > 0 ? (
        <PressableSurface
          feedback="solid"
          onPress={() => setOpen((value) => !value)}
          style={[styles.row, styles.moreRow]}
          accessibilityLabel={open ? 'Mostrar menos recordes' : 'Mostrar todos os recordes'}
        >
          <Meta>{open ? 'Mostrar menos' : `Todos os ${records.length} movimentos`}</Meta>
          {/* A mesma seta do resto do app, girada: para baixo abre, para cima fecha. */}
          <View style={open ? styles.chevronUp : styles.chevronDown}>
            <ChevronRightIcon size={14} color={colors.textSecondary} />
          </View>
        </PressableSurface>
      ) : null}

      {records.length === 0 ? (
        <EmptyState
          title="Nenhum recorde ainda"
          message="Seus recordes aparecem aqui depois do primeiro treino."
          action={{ label: 'Começar treino', onPress: onStart }}
        />
      ) : null}
    </Card>
  );
}

function RecordRow({ record }: { record: ExerciseRecord }) {
  return (
    <View style={styles.row}>
      <Body numberOfLines={1} style={styles.rowName}>
        {record.exerciseName}
      </Body>
      <Mono style={styles.recordColumn}>{formatWeight(record.heaviestKg)}</Mono>
      <Mono style={[styles.recordColumn, styles.recordSecondary]}>
        {formatVolume(record.bestVolume)}
      </Mono>
    </View>
  );
}

/**
 * A carga mais pesada de um exercicio, treino a treino, nas ultimas semanas.
 *
 * Tem consulta propria, com o exercicio nas deps: trocar de exercicio busca so
 * esta serie, sem recarregar a aba. Abre no exercicio mais treinado da janela.
 * A troca e uma fileira de chips que rola de lado, e nao uma folha de opcoes:
 * com uma dezena de exercicios a folha passaria da altura da tela, e ela nao
 * rola.
 */
function ProgressCard({
  candidates,
  since,
  width,
}: {
  candidates: readonly ProgressCandidate[];
  since: string;
  width: number;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [pointSelected, setPointSelected] = useState<number | null>(null);
  // O escolhido pode ter saido da lista (apagado, ou a janela andou): volta ao
  // primeiro em vez de mostrar um grafico vazio.
  const selected =
    candidates.find((candidate) => candidate.exerciseId === chosen) ?? candidates[0] ?? null;
  const exerciseId = selected?.exerciseId ?? null;

  const { data } = useQuery(
    useCallback(
      () => (exerciseId ? exerciseProgress(exerciseId, since) : Promise.resolve([])),
      [exerciseId, since],
    ),
  );
  const points = data ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  const pointIndex = inRange(pointSelected, points.length);
  const shown = points[pointIndex ?? points.length - 1];

  return (
    <Card>
      {/* O nome do exercicio nao entra no titulo: o chip aceso ja diz qual e. */}
      <CardTitle icon={<TrendIcon size={18} color={theme.onSurfaceVariant} />}>Progressão</CardTitle>

      {candidates.length === 0 ? (
        <Meta style={styles.empty}>
          {`Nenhum exercício com carga em 2 treinos nas últimas ${WEEKS} semanas.`}
        </Meta>
      ) : (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipsScroll}
            contentContainerStyle={styles.chips}
          >
            {candidates.map((candidate) => (
              <Chip
                key={candidate.exerciseId}
                label={candidate.exerciseName}
                selected={candidate.exerciseId === exerciseId}
                onPress={() => {
                  setChosen(candidate.exerciseId);
                  setPointSelected(null);
                }}
              />
            ))}
          </ScrollView>

          {first && last && shown ? (
            <>
              <View style={styles.chartHead}>
                <StatNumber
                  value={formatWeight(shown.weightKg)}
                  unit="kg"
                  size={fontSize.numberDisplay}
                />
                <Meta>
                  {pointIndex === null
                    ? `${signedDelta(last.weightKg - first.weightKg, formatWeight)} kg em ${WEEKS} sem · ${points.length} treinos`
                    : shortDate(fromDateKey(shown.date))}
                </Meta>
              </View>
              <LineChart
                values={points.map((point) => point.weightKg)}
                width={width}
                selected={pointIndex}
                onSelect={setPointSelected}
                formatTick={formatWeight}
                months={monthTicks(points.map((point) => point.date))}
                cursorLabel={(index) => shortDate(fromDateKey(points[index].date))}
                accessibilityLabel="Progressão de carga"
                describe={(index) =>
                  `${shortDate(fromDateKey(points[index].date))}, ${formatWeight(points[index].weightKg)} kg`
                }
              />
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  chartHead: {
    marginTop: spacing.sm,
    marginBottom: spacing.xl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
    marginTop: spacing.sm,
  },
  rowName: {
    flex: 1,
    fontSize: fontSize.body,
    marginRight: spacing.md,
  },
  recordsHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  recordsTitle: {
    flex: 1,
  },
  // Largura fixa para as colunas alinharem de uma linha para a outra.
  recordColumn: {
    width: RECORD_COLUMN_WIDTH,
    textAlign: 'right',
  },
  recordSecondary: {
    color: colors.textSecondary,
  },
  moreRow: {
    alignItems: 'center',
  },
  chevronDown: {
    transform: [{ rotate: '90deg' }],
  },
  chevronUp: {
    transform: [{ rotate: '-90deg' }],
  },
  empty: {
    paddingTop: spacing.lg,
  },
  // Sangra ate a borda do card para os chips rolarem por baixo do padding, sem
  // cortar o primeiro no meio.
  chipsScroll: {
    marginTop: spacing.md,
    marginHorizontal: -spacing.xl,
  },
  chips: {
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
});

/** Titulo de card de Numeros: icone de contorno a esquerda e o nome. */
function CardTitle({ icon, children }: { icon: React.ReactNode; children: string }) {
  return (
    <View style={titleStyles.row}>
      {icon}
      <Label>{children}</Label>
    </View>
  );
}

const titleStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
