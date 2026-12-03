import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HELP_TOPICS, filterHelp } from '@/domain/help';
import { fonts, fontSize, layout, shape, spacing, theme } from '@/theme/tokens';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ChevronRightIcon } from '@/ui/icons';
import { Header, Screen } from '@/ui/Screen';
import { Body, Meta } from '@/ui/Text';

/**
 * Ajuda: perguntas curtas, uma por tarefa, com busca (heuristica 10 de Nielsen).
 *
 * Cada resposta e a sequencia de toques da tarefa, com os mesmos nomes dos
 * botoes do app. Uma aberta por vez: a tela nunca vira uma parede de texto.
 */
export default function HelpScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const topics = filterHelp(HELP_TOPICS, search);

  return (
    <Screen>
      <Header title="Ajuda" back />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <TextInput
          style={styles.search}
          value={search}
          onChangeText={setSearch}
          placeholder="Buscar, por exemplo: desfazer"
          placeholderTextColor={theme.onSurfaceVariant}
          accessibilityLabel="Buscar na ajuda"
          returnKeyType="search"
        />

        {topics.length > 0 ? (
          <Card style={styles.list}>
            {topics.map((topic, index) => {
              const expanded = open === topic.question;
              return (
                <Pressable
                  key={topic.question}
                  onPress={() => setOpen(expanded ? null : topic.question)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  style={[styles.row, index > 0 && styles.divided]}
                >
                  <View style={styles.question}>
                    <Body style={styles.questionText}>{topic.question}</Body>
                    <View style={expanded && styles.chevronOpen}>
                      <ChevronRightIcon size={18} color={theme.outline} />
                    </View>
                  </View>
                  {expanded
                    ? topic.steps.map((step, position) => (
                        <Meta key={step} style={styles.step}>{`${position + 1}. ${step}`}</Meta>
                      ))
                    : null}
                </Pressable>
              );
            })}
          </Card>
        ) : (
          <Meta style={styles.none}>Nada encontrado. Tente outra palavra, como treino ou peso.</Meta>
        )}

        <Button
          variant="inline"
          label="Rever como o app funciona"
          onPress={() => router.push({ pathname: '/onboarding', params: { replay: '1' } })}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: layout.screen,
    gap: layout.cardGap,
  },
  search: {
    height: 50,
    paddingVertical: 0,
    borderRadius: shape.control,
    paddingHorizontal: spacing.lg,
    backgroundColor: theme.surfaceContainerHigh,
    color: theme.onSurface,
    fontFamily: fonts.sans,
    fontSize: fontSize.body,
  },
  list: {
    paddingVertical: spacing.xs,
  },
  row: {
    minHeight: 56,
    justifyContent: 'center',
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  divided: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.outlineVariant,
  },
  question: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  questionText: {
    flex: 1,
    fontFamily: fonts.sansSemiBold,
  },
  chevronOpen: {
    transform: [{ rotate: '90deg' }],
  },
  step: {
    color: theme.onSurface,
  },
  none: {
    textAlign: 'center',
    paddingVertical: spacing.xl,
  },
});
