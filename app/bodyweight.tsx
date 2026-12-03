import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteBodyWeightLog, listBodyWeightLogs, logBodyWeight } from '@/db/repo';
import { formatWeight } from '@/domain/volume';
import { bumpData, useQuery } from '@/store/data';
import { colors, fontSize, hitSlop, radius, spacing } from '@/theme/tokens';
import { relativeTime } from '@/ui/relative';
import { ConfirmModal } from '@/ui/ConfirmModal';
import { confirm } from '@/ui/haptics';
import { PressableSurface } from '@/ui/PressableSurface';
import { LoadError } from '@/ui/LoadError';
import { goBackOr } from '@/ui/navigation';
import { Header, Screen } from '@/ui/Screen';
import { StatNumber } from '@/ui/StatNumber';
import { Body, Label, Meta } from '@/ui/Text';
import { MinusIcon, PlusIcon, TrashIcon } from '@/ui/icons';

const STEP = 0.1;

/**
 * Log de peso corporal — a tela do mockup com o numero gigante.
 *
 * O valor inicial e o ultimo registro, nao zero: peso muda em decimos, e
 * comecar do ultimo torna o ajuste um ou dois toques.
 */
export default function BodyWeightScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data, error, reload } = useQuery(useCallback(() => listBodyWeightLogs(20), []));
  const logs = data ?? [];

  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? logs[0]?.weightKg ?? 75;

  const nudge = (delta: number) =>
    setDraft(Math.max(0, Math.round((value + delta) * 10) / 10));

  // Ref, e nao estado: dois toques no mesmo quadro passariam pelo estado antigo
  // e gravariam o peso duas vezes.
  const busy = useRef(false);
  const [removing, setRemoving] = useState<{ id: string; weightKg: number } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const save = async () => {
    if (busy.current) return;
    busy.current = true;
    setActionError(null);
    try {
      await logBodyWeight(value);
      confirm();
      bumpData();
      goBackOr(router, '/');
    } catch {
      setActionError('O peso não foi salvo. Toque em Salvar peso para tentar de novo.');
    } finally {
      busy.current = false;
    }
  };

  const remove = async (id: string) => {
    if (busy.current) return;
    busy.current = true;
    setActionError(null);
    try {
      await deleteBodyWeightLog(id);
      bumpData();
      reload();
    } catch {
      setActionError('O registro não foi apagado. Tente de novo.');
    } finally {
      busy.current = false;
    }
  };

  return (
    <Screen>
      <Header title="Peso corporal" back />

      <View style={styles.dial}>
        <Label>Quilos</Label>
        <View style={styles.dialRow}>
          <PressableSurface
            hitSlop={hitSlop}
            onPress={() => nudge(-STEP)}
            accessibilityLabel="Diminuir 0,1 kg"
            pressedOpacity={0.6}
            borderRadius={radius.pill}
            style={styles.nudge}
          >
            <MinusIcon size={18} color={colors.textSecondary} />
          </PressableSurface>

          <StatNumber value={formatWeight(value)} size={fontSize.numberHero} />

          <PressableSurface
            hitSlop={hitSlop}
            onPress={() => nudge(STEP)}
            accessibilityLabel="Aumentar 0,1 kg"
            pressedOpacity={0.6}
            borderRadius={radius.pill}
            style={styles.nudge}
          >
            <PlusIcon size={18} color={colors.textSecondary} />
          </PressableSurface>
        </View>

        <View style={styles.coarse}>
          {[-1, -0.5, 0.5, 1].map((delta) => (
            <PressableSurface
              key={delta}
              onPress={() => nudge(delta)}
              pressedOpacity={0.6}
              borderRadius={radius.pill}
              style={styles.chip}
            >
              <Label>
                {delta > 0 ? '+' : '−'}
                {formatWeight(Math.abs(delta))}
              </Label>
            </PressableSurface>
          ))}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.history, { paddingBottom: insets.bottom + 120 }]}
        showsVerticalScrollIndicator={false}
      >
        <Label style={styles.historyTitle}>Registros recentes</Label>
        {error ? <LoadError error={error} onRetry={reload} /> : null}
        {actionError ? <Meta style={styles.actionError}>{actionError}</Meta> : null}

        {logs.map((log) => (
          <View key={log.id} style={styles.logRow}>
            <View>
              <Body>{formatWeight(log.weightKg)} kg</Body>
              <Meta>{relativeTime(log.loggedAt)}</Meta>
            </View>
            <Pressable
              hitSlop={hitSlop}
              onPress={() => setRemoving(log)}
              accessibilityRole="button"
              accessibilityLabel={`Apagar o registro de ${formatWeight(log.weightKg)} kg`}
            >
              <TrashIcon size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        ))}

        {logs.length === 0 ? (
          <Meta style={styles.empty}>Nenhum registro ainda.</Meta>
        ) : null}
      </ScrollView>

      <PressableSurface
        onPress={save}
        pressedOpacity={0.6}
        borderRadius={radius.pill}
        style={[styles.save, { bottom: insets.bottom + spacing.xl }]}
      >
        <Body style={styles.saveLabel}>Salvar peso</Body>
      </PressableSurface>

      <ConfirmModal
        visible={removing != null}
        title={`Apagar o registro de ${formatWeight(removing?.weightKg ?? 0)} kg?`}
        message="Não dá para desfazer."
        cancelLabel="Cancelar"
        confirmLabel="Apagar"
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing.id)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  dial: {
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xl,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  dialRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  nudge: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  coarse: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  chip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  history: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
  },
  historyTitle: {
    marginBottom: spacing.md,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  empty: {
    paddingVertical: spacing.xxl,
  },
  actionError: {
    marginBottom: spacing.md,
  },
  save: {
    position: 'absolute',
    left: spacing.xl,
    right: spacing.xl,
    height: 54,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveLabel: {
    color: colors.textOnAccent,
  },
});
