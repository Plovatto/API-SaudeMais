import type { Message } from '../../lib/messages.js';

export const endpointRequired: Message = { pt: 'Informe o endereço da inscrição.', en: 'Enter the subscription endpoint.' };

export const endpointInvalid: Message = {
  pt: 'Informe um endereço https válido, com até 2048 caracteres.',
  en: 'Enter a valid https address of up to 2048 characters.',
};

export const endpointUnsupported: Message = {
  pt: 'Este endereço não pertence a um serviço de notificações de navegador conhecido.',
  en: 'This address does not belong to a known browser push service.',
};

export const keyInvalid: Message = {
  pt: 'Informe a chave da inscrição, com até 256 caracteres.',
  en: 'Enter the subscription key, up to 256 characters.',
};
