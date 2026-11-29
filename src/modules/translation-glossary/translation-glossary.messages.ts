import { MAX_GLOSSARY_ENTRIES } from '../../database/schema/translation-glossary.js';
import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const entryNotFound: Message = {
  pt: 'Termo do glossário não encontrado.',
  en: 'Glossary entry not found.',
};

export const unknownBuiltIn: Message = {
  pt: 'Não existe termo padrão com essa chave.',
  en: 'There is no built-in entry with this key.',
};

export const termsRequired: Message = {
  pt: 'Informe os termos em português, inglês e espanhol.',
  en: 'Enter the terms in Portuguese, English and Spanish.',
};

export const termsNotAllowed: Message = {
  pt: 'Um termo padrão desativado não leva termos próprios.',
  en: 'A disabled built-in entry takes no terms of its own.',
};

export const reactivateWithTerms: Message = {
  pt: 'Este termo padrão está desativado; envie `active: true` junto com os termos para usá-los.',
  en: 'This built-in entry is disabled; send `active: true` with the terms to use them.',
};

export const uniqueConflicts = {
  translation_glossary_terms_language_folded_key: {
    code: 'TERM_TAKEN',
    field: 'terms',
    message: {
      pt: 'Um desses termos já está em outro item do glossário no mesmo idioma.',
      en: 'One of these terms is already in another glossary entry in the same language.',
    },
  },
  translation_glossary_entries_built_in_key_key: {
    code: 'BUILT_IN_OVERRIDDEN',
    field: 'builtInKey',
    message: {
      pt: 'Esse termo padrão já foi alterado; edite a alteração existente.',
      en: 'This built-in entry has already been changed; edit the existing change.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const GLOSSARY_LIMIT_CODE = 'GLOSSARY_LIMIT_REACHED';

export const glossaryLimit: Message = {
  pt: `O glossário aceita no máximo ${MAX_GLOSSARY_ENTRIES} itens do administrador; apague um antes de continuar.`,
  en: `The glossary accepts at most ${MAX_GLOSSARY_ENTRIES} administrator entries; delete one before continuing.`,
};
