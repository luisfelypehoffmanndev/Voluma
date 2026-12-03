import { HELP_TOPICS, filterHelp } from '../help';

describe('filterHelp', () => {
  it('sem busca devolve tudo', () => {
    expect(filterHelp(HELP_TOPICS, '  ')).toEqual(HELP_TOPICS);
  });

  it('acha sem acento e sem caixa', () => {
    const found = filterHelp(HELP_TOPICS, 'SERIE').map((topic) => topic.question);
    expect(found).toContain('Como registro uma série?');
  });

  it('acha pela palavra-chave, mesmo fora da pergunta', () => {
    expect(filterHelp(HELP_TOPICS, 'balança')).toHaveLength(1);
  });

  it('devolve vazio quando nada casa', () => {
    expect(filterHelp(HELP_TOPICS, 'xyz')).toEqual([]);
  });
});
