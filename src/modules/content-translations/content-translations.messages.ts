import type { Message } from '../../lib/messages.js';

export const requiredSourceText: Message = {
  pt: 'O texto original não pode ficar vazio.',
  en: 'The original text cannot be empty.',
};

export const translationInRequestLocale: Message = {
  pt: 'Envie o texto deste idioma nos campos principais, não em translations.',
  en: 'Send the text in this language in the main fields, not in translations.',
};

export const sameLanguages: Message = {
  pt: 'Escolha idiomas diferentes para a tradução.',
  en: 'Choose different languages for the translation.',
};

export const emptyOriginal: Message = {
  pt: 'Preencha o texto original antes de traduzir este campo.',
  en: 'Fill in the original text before translating this field.',
};
