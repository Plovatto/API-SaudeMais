import type { Message } from '../../lib/messages.js';

export interface AssistantErrorSpec {
  status: 409 | 429 | 503;
  code: string;
  message: Message;
}

export const assistantErrors = {
  disabled: {
    status: 503,
    code: 'ASSISTANT_DISABLED',
    message: {
      pt: 'O Assistente Saúde+ está desligado no momento.',
      en: 'The Saúde+ Assistant is turned off right now.',
    },
  },
  unavailable: {
    status: 503,
    code: 'ASSISTANT_UNAVAILABLE',
    message: {
      pt: 'O assistente está muito procurado agora. Tente de novo em alguns minutos.',
      en: 'The assistant is very busy right now. Try again in a few minutes.',
    },
  },
  dailyLimit: {
    status: 429,
    code: 'ASSISTANT_DAILY_LIMIT',
    message: {
      pt: 'Você chegou ao limite de mensagens de hoje. Amanhã dá para conversar de novo.',
      en: 'You have reached today’s message limit. You can chat again tomorrow.',
    },
  },
  consentRequired: {
    status: 409,
    code: 'ASSISTANT_CONSENT_REQUIRED',
    message: {
      pt: 'Leia e aceite o aviso do assistente antes de conversar.',
      en: 'Read and accept the assistant notice before chatting.',
    },
  },
  busy: {
    status: 409,
    code: 'ASSISTANT_BUSY',
    message: {
      pt: 'O assistente ainda está respondendo a mensagem anterior.',
      en: 'The assistant is still answering the previous message.',
    },
  },
  conversationReset: {
    status: 409,
    code: 'ASSISTANT_CONVERSATION_RESET',
    message: {
      pt: 'A conversa foi reiniciada. Envie a mensagem de novo.',
      en: 'The conversation was restarted. Send the message again.',
    },
  },
  actionResolved: {
    status: 409,
    code: 'ASSISTANT_ACTION_RESOLVED',
    message: {
      pt: 'Esta ação já foi resolvida.',
      en: 'This action has already been resolved.',
    },
  },
} satisfies Record<string, AssistantErrorSpec>;

export const actionNotFound: Message = {
  pt: 'Ação não encontrada.',
  en: 'Action not found.',
};

export const emptyReply: Message = {
  pt: 'Não consegui responder isso. Tente perguntar de outro jeito.',
  en: 'I could not answer that. Try asking in another way.',
};

export const reportsAreaOnly: Message = {
  pt: 'O assistente dos relatórios é só da área do administrador.',
  en: 'The reports assistant is only for the admin area.',
};

export const actionTexts = {
  expired: {
    title: { pt: 'Esta confirmação venceu', en: 'This confirmation has expired' },
    text: { pt: 'Peça de novo ao assistente.', en: 'Ask the assistant again.' },
  },
  cancelled: {
    title: { pt: 'Ação cancelada', en: 'Action cancelled' },
    text: { pt: 'Nada foi alterado.', en: 'Nothing was changed.' },
  },
  failed: {
    title: { pt: 'Não deu para concluir', en: 'It could not be completed' },
  },
  forbidden: {
    text: { pt: 'Você não tem mais acesso a esta ação.', en: 'You no longer have access to this action.' },
  },
} satisfies Record<string, Record<string, Message>>;
