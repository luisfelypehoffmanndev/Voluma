/** Uma pergunta da Ajuda e os toques que a resolvem. */
export type HelpTopic = { question: string; steps: readonly string[]; keywords: string };

/** Os nomes entre aspas sao os dos botoes do app: mudou o botao, mude aqui. */
export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    question: 'Como começo o treino?',
    steps: ['Abra a aba Hoje.', 'Toque em "Começar treino".'],
    keywords: 'iniciar hoje continuar',
  },
  {
    question: 'Como registro uma série?',
    steps: [
      'No treino, confira o peso e as repetições.',
      'Toque em "Concluir série". O app passa para a próxima sozinho.',
    ],
    keywords: 'marcar feita concluir',
  },
  {
    question: 'Como mudo o peso ou as repetições?',
    steps: ['Toque em + ou − embaixo do número.', 'Ou toque no número e digite.'],
    keywords: 'carga aumentar diminuir kg reps',
  },
  {
    question: 'Marquei uma série sem querer. E agora?',
    steps: [
      'Toque em "Desfazer" no aviso que aparece embaixo.',
      'Se o aviso sumiu, toque em … no exercício e em "Desfazer última série".',
    ],
    keywords: 'desfazer errado engano voltar desmarcar',
  },
  {
    question: 'Como pulo um exercício e trago ele de volta?',
    steps: [
      'Toque em … no exercício e em "Pular hoje".',
      'Para trazer de volta, desça até "Pulados hoje" e toque em "Desfazer".',
    ],
    keywords: 'pular desfazer aparelho ocupado',
  },
  {
    question: 'Como mudo o treino de um dia?',
    steps: [
      'Abra a aba Plano e toque no dia.',
      'Toque em "Adicionar exercício" ou na lixeira para tirar um.',
    ],
    keywords: 'plano adicionar remover exercicio semana',
  },
  {
    question: 'O que é volume?',
    steps: [
      'É o total de peso que você levantou.',
      'A conta é: repetições × peso, somando todas as séries.',
      'Exemplo: 3 séries de 10 com 40 kg são 1200 kg.',
    ],
    keywords: 'total kg levantado significado',
  },
  {
    question: 'Onde vejo quanto levantei na semana?',
    steps: ['Abra a aba Hoje.', 'Veja "Volume dos últimos 7 dias". Toque nele para ver os gráficos.'],
    keywords: 'volume historico numeros semana grafico',
  },
  {
    question: 'Como registro meu peso corporal?',
    steps: ['Abra a aba Perfil.', 'Toque em "Peso corporal".', 'Ajuste com + e − e toque em "Salvar peso".'],
    keywords: 'peso corpo balanca',
  },
  {
    question: 'O que é Push, Pull e Legs?',
    steps: [
      'Push (empurrar): peito, ombro e tríceps.',
      'Pull (puxar): costas e bíceps.',
      'Legs: pernas.',
    ],
    keywords: 'divisao treino pronto empurrar puxar pernas',
  },
];

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Sem acento e sem caixa: quem digita "serie" acha "série". */
export function filterHelp(topics: readonly HelpTopic[], search: string): readonly HelpTopic[] {
  const term = normalize(search);
  if (!term) return topics;
  return topics.filter((topic) =>
    normalize([topic.question, ...topic.steps, topic.keywords].join(' ')).includes(term),
  );
}
