import type { ExamKind } from '../../database/schema/catalog.js';
import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const clientNotFound: Message = { pt: 'Integração não encontrada.', en: 'Integration not found.' };

export const examNotFound: Message = { pt: 'Nenhum exame tem este código.', en: 'No exam has this code.' };

export const clientConflicts = {
  integration_clients_name_key: {
    code: 'NAME_TAKEN',
    field: 'name',
    message: { pt: 'Já existe uma integração com esse nome.', en: 'An integration with this name already exists.' },
  },
} satisfies Record<string, FieldConflict>;

export const resultConflicts = {
  otherResult: {
    code: 'RESULT_EXISTS',
    field: 'externalId',
    message: {
      pt: 'Este exame já tem um resultado com outro externalId.',
      en: 'This exam already has a result with a different externalId.',
    },
  },
  final: {
    code: 'RESULT_FINAL',
    field: 'status',
    message: {
      pt: 'Este resultado já foi publicado com outro conteúdo. Para corrigi-lo, envie status amended.',
      en: 'This result was already published with different content. To correct it, send status amended.',
    },
  },
  notPublished: {
    code: 'RESULT_NOT_PUBLISHED',
    field: 'status',
    message: {
      pt: 'Este exame ainda não tem resultado. Envie a primeira publicação com status final.',
      en: 'This exam has no result yet. Send the first publication with status final.',
    },
  },
  exam_results_client_external_id_key: {
    code: 'EXTERNAL_ID_TAKEN',
    field: 'externalId',
    message: {
      pt: 'Este externalId já foi usado no resultado de outro exame.',
      en: 'This externalId was already used for the result of another exam.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const issuedInFuture: FieldConflict = {
  code: 'ISSUED_IN_FUTURE',
  field: 'issuedAt',
  message: { pt: 'A data de emissão não pode estar no futuro.', en: 'The issue date cannot be in the future.' },
};

export const notEligible: FieldConflict = {
  code: 'NOT_ELIGIBLE',
  field: 'examCode',
  message: {
    pt: 'Este exame foi cancelado ou ainda não aconteceu, então não recebe resultado.',
    en: 'This exam was canceled or has not taken place yet, so it cannot receive a result.',
  },
};

export const wrongFormat = {
  lab: {
    code: 'WRONG_RESULT_FORMAT',
    field: 'items',
    message: { pt: 'Exame laboratorial recebe itens, não laudo.', en: 'A lab exam takes items, not a report.' },
  },
  imaging: {
    code: 'WRONG_RESULT_FORMAT',
    field: 'report',
    message: { pt: 'Exame de imagem recebe laudo, não itens.', en: 'An imaging exam takes a report, not items.' },
  },
} satisfies Record<ExamKind, FieldConflict>;

export const imagesUnavailable: Message = {
  pt: 'O armazenamento de imagens não está configurado nesta API.',
  en: 'Image storage is not configured on this API.',
};

export const imageNotUploaded: FieldConflict = {
  code: 'IMAGE_NOT_UPLOADED',
  field: 'images',
  message: {
    pt: 'Envie cada imagem pela URL de envio antes de publicar o resultado, com o mesmo tipo e tamanho informados.',
    en: 'Upload each image to its upload URL before publishing the result, with the same type and size declared.',
  },
};

export const imageInvalid: FieldConflict = {
  code: 'IMAGE_INVALID',
  field: 'images',
  message: {
    pt: 'Cada imagem deve ser um PNG ou JPEG válido, com no máximo 8192 pixels de largura e altura e 16 milhões de pixels.',
    en: 'Each image must be a valid PNG or JPEG of at most 8192 pixels in width and height and 16 million pixels.',
  },
};

export const imageChecksumMismatch: FieldConflict = {
  code: 'IMAGE_CHECKSUM_MISMATCH',
  field: 'images',
  message: {
    pt: 'O SHA-256 informado não corresponde ao arquivo enviado.',
    en: 'The SHA-256 sent does not match the uploaded file.',
  },
};

export const imagesNeedReport: FieldConflict = {
  code: 'WRONG_RESULT_FORMAT',
  field: 'images',
  message: { pt: 'Só exame de imagem recebe imagens.', en: 'Only an imaging exam takes images.' },
};
