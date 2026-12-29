import type { T } from '../../core/demo.ts'
import type { Scope } from './session.ts'

export function sectionName(scope: Scope, t: T) {
  return {
    table: t('Таблица', 'Table'),
    study: t('Пошаговая проверка', 'Step-by-step check'),
    quality: t('Качество данных', 'Data quality'),
    finding: t('Проблема', 'Finding'),
    preparation: t('Подготовка', 'Preparation'),
    comparison: t('Сравнение версий', 'Version comparison'),
    dictionary: t('Словарь', 'Dictionary'),
  }[scope.section]
}

export function promptsFor(scope: Scope, t: T) {
  if (scope.missing)
    return [
      t('Насколько существенны пропуски?', 'How important are the missing values?'),
      t('Как исследовать причины пропусков?', 'How can I investigate the causes?'),
      t('Какие способы обработки подходят?', 'How should I handle them?'),
      t(
        'Как изменится результат после удаления записей?',
        'What would change if we removed those records?',
      ),
    ]
  switch (scope.section) {
    case 'table':
      return [
        t('Как проверить качество данных?', 'How do I check data quality?'),
        t('Как сравнить группы по числу записей?', 'How can I compare group sizes?'),
      ]
    case 'preparation':
      return [
        t('Что проверить перед изменением данных?', 'What should I check before changing the data?'),
        t('Чем опасно объединение категорий?', 'What risks come with merging categories?'),
      ]
    case 'comparison':
      return [
        t('Как изменения влияют на вывод?', 'How do the changes affect my conclusion?'),
        t('Что проверить в новой версии?', 'What should I check in the new version?'),
      ]
    default:
      return [
        t('Объяснить результат', 'Explain the result'),
        t('Почему это могло произойти?', 'What might explain this?'),
        t('Как это влияет на анализ?', 'How does this affect the analysis?'),
        t('Предложить дополнительную проверку', 'Suggest another check'),
        t('Предложить способ обработки', 'Suggest how to handle this'),
      ]
  }
}
