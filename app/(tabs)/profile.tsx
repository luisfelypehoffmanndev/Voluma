import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { listBodyWeightLogs } from '@/db/repo';
import type { Profile } from '@/domain/types';
import { formatWeight } from '@/domain/volume';
import { useQuery } from '@/store/data';
import { FLAG_STAFF_PANEL, STAFF_PANEL_NOTICE, useFlag } from '@/store/flags';
import { useFriends } from '@/store/friends';
import { usePrefs } from '@/store/prefs';
import { useProfile } from '@/store/profile';
import { useAuth } from '@/sync/auth';
import { signedAvatarUrls } from '@/sync/avatar';
import { syncStatusText } from '@/sync/status';
import { isCloudConfigured } from '@/sync/supabase';
import { fonts, people, shape, spacing, theme } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Button } from '@/ui/Button';
import { ConfirmModal } from '@/ui/ConfirmModal';
import { confirm, preview } from '@/ui/haptics';
import {
  ChevronRightIcon,
  CloudIcon,
  HelpIcon,
  ImageIcon,
  PeopleIcon,
  PersonIcon,
  PhoneIcon,
  ShareIcon,
  SignOutIcon,
  SyncIcon,
  TrashIcon,
  type IconProps,
} from '@/ui/icons';
import { LoadError } from '@/ui/LoadError';
import { PressableSurface } from '@/ui/PressableSurface';
import { pickAvatar } from '@/ui/profile/pickAvatar';
import { relativeTime } from '@/ui/relative';
import { Header, Screen } from '@/ui/Screen';
import { useTabBarClearance } from '@/ui/tabBar';
import { Body, Meta } from '@/ui/Text';

/**
 * Perfil: o que e seu e nao e treino — peso, preferencias, conta, creditos.
 *
 * Quem voce e em cima, o peso como numero, e o resto numa lista curta. Cada
 * linha diz uma coisa so: o card por item repetia o titulo na linha de baixo
 * ("Peso corporal" / "Registrar peso") e fazia a tela rolar sem precisar.
 */
export default function ProfileScreen() {
  const clearance = useTabBarClearance();
  const { error, data: weights, reload } = useQuery(useCallback(() => listBodyWeightLogs(1), []));
  const signedIn = useAuth((state) => state.status === 'signedIn');

  return (
    <Screen>
      <Header title="Perfil" />

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: clearance }]}
        showsVerticalScrollIndicator={false}
      >
        {signedIn ? <Identity /> : null}

        {/* So o peso le o banco nesta tela; o resto continua funcionando mesmo
            se a consulta falhar. */}
        {error ? <LoadError error={error} onRetry={reload} /> : <Weight latest={weights?.[0] ?? null} />}

        {signedIn ? <SocialGroup /> : null}

        <AppGroup />

        {/* Nao e enfeite: as figuras sao CC BY-SA 4.0, e BY quer dizer que o
            credito tem que estar visivel para quem usa o app. */}
        <Meta style={styles.credits}>
          Figuras dos exercícios: Bryl Lim, workout-guide, derivado de Everkinetic, CC BY-SA 4.0
        </Meta>
      </ScrollView>
    </Screen>
  );
}

/** A foto, o @ e o caminho para mudar os dois. */
function Identity() {
  const router = useRouter();
  const { profile, loading, error } = useProfile();
  const path = profile?.avatarPath ?? null;
  const uri = useAvatarUri(path);
  const meta = profileMeta({ profile, loading, error });

  return (
    <View style={styles.identity}>
      <Avatar handle={profile?.handle ?? ''} uri={uri} path={path} color={people.self} size={56} />
      <View style={styles.identityText}>
        <Text style={styles.handle} numberOfLines={1}>
          {profile ? `@${profile.handle}` : 'Sua conta'}
        </Text>
        {meta ? <Meta>{meta}</Meta> : null}
      </View>
      <Button
        variant="inline"
        label={profile ? 'Editar' : 'Definir @'}
        onPress={() => router.push('/profile-setup')}
      />
    </View>
  );
}

/** A URL guarda de qual caminho ela e: trocou a foto, a antiga deixa de valer. */
function useAvatarUri(path: string | null): string | null {
  const [signed, setSigned] = useState<{ path: string; uri: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!path) return;
    signedAvatarUrls([path])
      .then((urls) => {
        if (!cancelled) setSigned({ path, uri: urls.get(path) ?? null });
      })
      // Sem URL fica a inicial: a foto e um enfeite desta tela, nao o conteudo.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [path]);

  return signed && signed.path === path ? signed.uri : null;
}

function profileMeta({
  profile,
  loading,
  error,
}: {
  profile: Profile | null;
  loading: boolean;
  error: string | null;
}): string | null {
  if (loading) return 'carregando…';
  // Sem cor de estado: a falha se comunica por texto, como no resto da tela.
  if (error) return `${error}, toque para tentar de novo`;
  if (!profile) return 'Como seus amigos te encontram';

  const traits = [
    profile.age === null ? null : `${profile.age} anos`,
    profile.trainingYears === null ? null : `${profile.trainingYears} de treino`,
  ].filter(Boolean);

  return traits.length > 0 ? traits.join(' · ') : null;
}

/** O peso corporal como numero, com o botao do lado. */
function Weight({ latest }: { latest: { weightKg: number; loggedAt: string } | null }) {
  const router = useRouter();

  return (
    <View style={styles.weight}>
      <View style={styles.weightText}>
        <Meta>Peso corporal</Meta>
        {latest ? (
          <Text style={styles.weightValue} maxFontSizeMultiplier={1.3}>
            {formatWeight(latest.weightKg)}
            <Text style={styles.weightUnit}> kg</Text>
          </Text>
        ) : (
          <Body>Nenhum registro ainda</Body>
        )}
        {latest ? <Meta>{relativeTime(latest.loggedAt)}</Meta> : null}
      </View>
      <Button variant="primary" label="Registrar" onPress={() => router.push('/bodyweight')} />
    </View>
  );
}

function SocialGroup() {
  const router = useRouter();
  const lists = useFriends((state) => state.lists);
  const { profile, save, loading } = useProfile();
  const setAvatar = useProfile((state) => state.setAvatar);
  const removeAvatar = useProfile((state) => state.removeAvatar);
  const [failure, setFailure] = useState<string | null>(null);

  async function choose() {
    setFailure(null);
    try {
      const jpeg = await pickAvatar();
      if (!jpeg) return;
      if ((await setAvatar(jpeg)) === 'error') setFailure('Não foi possível salvar a foto');
    } catch {
      setFailure('Não foi possível abrir a foto');
    }
  }

  async function remove() {
    setFailure(null);
    if ((await removeAvatar()) === 'error') setFailure('Não foi possível remover a foto');
  }

  const hasPhoto = profile?.avatarPath != null;

  return (
    <Group>
      <Row
        icon={PeopleIcon}
        label="Amigos"
        value={friendsValue(lists.accepted.length, lists.incoming.length)}
        onPress={() => router.push('/friends')}
      />
      {profile ? (
        <>
          <Row
            icon={ShareIcon}
            label="Mostrar meus números"
            meta={profile.sharesStats ? 'Seus amigos veem seus números' : 'Ninguém vê seus números'}
            toggle={profile.sharesStats}
            onPress={() => {
              confirm();
              void save({ sharesStats: !profile.sharesStats }, true);
            }}
          />
          <Row
            icon={ImageIcon}
            label={hasPhoto ? 'Trocar foto' : 'Escolher foto'}
            meta={failure ?? 'Só seus amigos veem'}
            disabled={loading}
            onPress={() => void choose()}
          />
          {hasPhoto ? (
            <Row icon={TrashIcon} label="Remover foto" disabled={loading} plain onPress={() => void remove()} />
          ) : null}
        </>
      ) : null}
    </Group>
  );
}

/** Pedido pendente vem antes do total: e o que espera resposta. */
function friendsValue(count: number, pending: number): string | undefined {
  if (pending > 0) return pending === 1 ? '1 pedido' : `${pending} pedidos`;
  return count > 0 ? String(count) : 'Adicionar';
}

function AppGroup() {
  const router = useRouter();
  const haptics = usePrefs((state) => state.haptics);
  const setHaptics = usePrefs((state) => state.setHaptics);
  const { status, email, syncing, pending, lastSync, runSync, signOut } = useAuth();
  const staffPanel = useFlag(FLAG_STAFF_PANEL);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const notice = staffPanel ? STAFF_PANEL_NOTICE : null;

  return (
    <Group>
      <Row
        icon={PhoneIcon}
        label="Vibrar ao concluir série"
        toggle={haptics}
        onPress={() => {
          // Vibra ao LIGAR, para o toque ser a propria demonstracao do que
          // acabou de ser ativado. Ao desligar, silencio.
          if (!haptics) preview();
          setHaptics(!haptics);
        }}
      />
      <Row icon={HelpIcon} label="Ajuda" onPress={() => router.push('/help')} />

      {!isCloudConfigured ? (
        <Row icon={CloudIcon} label="Modo offline" meta="Seus treinos ficam salvos neste aparelho" />
      ) : status !== 'signedIn' ? (
        <Row
          icon={PersonIcon}
          label="Entrar"
          meta={['Salva seus treinos na nuvem', notice].filter(Boolean).join('. ')}
          onPress={() => router.push('/login')}
        />
      ) : (
        <>
          <Row
            icon={CloudIcon}
            label={email ?? 'Nuvem'}
            meta={[syncStatusText(syncing, pending, lastSync?.error ?? null), notice]
              .filter(Boolean)
              .join('. ')}
            trailing={<SyncIcon size={20} color={theme.outline} />}
            accessibilityLabel="Sincronizar agora"
            disabled={syncing}
            onPress={() => void runSync()}
          />
          <Row
            icon={SignOutIcon}
            label="Sair"
            meta="Apaga os dados deste aparelho"
            plain
            onPress={() => setConfirmingSignOut(true)}
          />
        </>
      )}

      <ConfirmModal
        visible={confirmingSignOut}
        title="Sair e apagar os dados deste aparelho?"
        message={
          // Sair apaga o banco local: o que ainda esta na fila nao volta.
          pending > 0
            ? `${pending} ${pending === 1 ? 'mudança ainda não foi sincronizada e vai se perder' : 'mudanças ainda não foram sincronizadas e vão se perder'}.`
            : 'O que já foi sincronizado volta quando você entrar de novo.'
        }
        cancelLabel="Cancelar"
        confirmLabel="Sair"
        onClose={() => setConfirmingSignOut(false)}
        onConfirm={() => void signOut()}
      />
    </Group>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <View style={styles.group}>{children}</View>;
}

type RowProps = {
  icon: (props: IconProps) => React.ReactElement;
  label: string;
  meta?: string | null;
  /** O dado curto a direita, antes da seta. */
  value?: string;
  /** Liga e desliga: a linha inteira e o alvo, a chave so mostra o estado. */
  toggle?: boolean;
  trailing?: ReactNode;
  /** Acao que nao abre tela: sem a seta. */
  plain?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  onPress?: () => void;
};

function Row({
  icon: Icon,
  label,
  meta,
  value,
  toggle,
  trailing,
  plain = false,
  disabled = false,
  accessibilityLabel,
  onPress,
}: RowProps) {
  const isToggle = toggle !== undefined;
  const content = (
    <View style={styles.row}>
      <Icon size={24} />
      <View style={styles.rowText}>
        <Body numberOfLines={1} style={styles.rowLabel}>
          {label}
        </Body>
        {meta ? <Meta>{meta}</Meta> : null}
      </View>
      {value ? <Meta>{value}</Meta> : null}
      {isToggle ? (
        <View style={[styles.track, toggle && styles.trackOn]}>
          <View style={[styles.knob, toggle && styles.knobOn]} />
        </View>
      ) : null}
      {trailing ?? (onPress && !isToggle && !plain ? <ChevronRightIcon size={16} color={theme.outline} /> : null)}
    </View>
  );

  if (!onPress) return content;
  return (
    <PressableSurface
      feedback="raised"
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={isToggle ? 'switch' : 'button'}
      accessibilityState={isToggle ? { checked: toggle } : undefined}
      accessibilityLabel={accessibilityLabel ?? [label, value, meta].filter(Boolean).join(', ')}
    >
      {content}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.xl,
    gap: spacing.lg,
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  identityText: {
    flex: 1,
  },
  handle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 18,
    color: theme.onSurface,
  },
  weight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.outlineVariant,
  },
  weightText: {
    flex: 1,
    gap: 2,
  },
  weightValue: {
    fontFamily: fonts.displayBold,
    fontSize: 42,
    lineHeight: 50,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
    color: theme.onSurface,
  },
  weightUnit: {
    fontFamily: fonts.sansMedium,
    fontSize: 18,
    letterSpacing: 0,
    color: theme.onSurfaceVariant,
  },
  group: {
    borderRadius: shape.card,
    overflow: 'hidden',
    // O fundo aparece so no vao de um fio entre as linhas: e o divisor.
    gap: StyleSheet.hairlineWidth,
    backgroundColor: theme.outlineVariant,
  },
  row: {
    backgroundColor: theme.surfaceContainer,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 58,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  rowText: {
    flex: 1,
  },
  rowLabel: {
    fontFamily: fonts.sansMedium,
  },
  // Desenhada: a chave do iOS 26 ignora a cor da bolinha, e branco sobre branco
  // nao diz se esta ligada.
  track: {
    width: 46,
    height: 28,
    padding: 3,
    borderRadius: shape.pill,
    backgroundColor: theme.surfaceContainerHighest,
  },
  trackOn: {
    alignItems: 'flex-end',
    backgroundColor: theme.primaryContainer,
  },
  knob: {
    width: 22,
    height: 22,
    borderRadius: shape.pill,
    backgroundColor: theme.onSurfaceVariant,
  },
  knobOn: {
    backgroundColor: theme.onPrimary,
  },
  credits: {
    paddingHorizontal: spacing.xs,
  },
});
