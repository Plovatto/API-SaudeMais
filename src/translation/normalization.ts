import type { TranslationLanguage } from './languages.js';
import { capitalizeLike, escapeRegExp, isUppercaseWord, WORD_START } from './text.js';

type Replacements = Record<string, string>;

const portuguese: Replacements = {
  nao: 'não',
  n: 'não',
  vc: 'você',
  voce: 'você',
  vcs: 'vocês',
  voces: 'vocês',
  pq: 'porque',
  q: 'que',
  tb: 'também',
  tbm: 'também',
  tambem: 'também',
  td: 'tudo',
  hj: 'hoje',
  amanha: 'amanhã',
  msg: 'mensagem',
  obg: 'obrigado',
  d: 'de',
  dps: 'depois',
  qdo: 'quando',
  qnd: 'quando',
  mto: 'muito',
  mt: 'muito',
  cmg: 'comigo',
  ngm: 'ninguém',
  ninguem: 'ninguém',
  alguem: 'alguém',
  blz: 'tudo bem',
  vlw: 'valeu',
  ta: 'está',
  tá: 'está',
  pra: 'para',
  ja: 'já',
  ate: 'até',
  apos: 'após',
  entao: 'então',
  porem: 'porém',
  sera: 'será',
  medico: 'médico',
  medica: 'médica',
  medicos: 'médicos',
  consultorio: 'consultório',
  horario: 'horário',
  horarios: 'horários',
  clinica: 'clínica',
  laboratorio: 'laboratório',
  saude: 'saúde',
  pressao: 'pressão',
  remedio: 'remédio',
  remedios: 'remédios',
  cabeca: 'cabeça',
  estomago: 'estômago',
  coracao: 'coração',
  nausea: 'náusea',
  vomito: 'vômito',
  visao: 'visão',
  embacada: 'embaçada',
  torax: 'tórax',
  ressonancia: 'ressonância',
  magnetica: 'magnética',
  triglicerideos: 'triglicerídeos',
  proximo: 'próximo',
  proxima: 'próxima',
  ultimo: 'último',
  ultima: 'última',
  mes: 'mês',
  tres: 'três',
  sabado: 'sábado',
  agua: 'água',
  possivel: 'possível',
  disponivel: 'disponível',
  endereco: 'endereço',
  informacao: 'informação',
  atencao: 'atenção',
  avaliacao: 'avaliação',
  medicacao: 'medicação',
  remarcacao: 'remarcação',
  confirmacao: 'confirmação',
  emergencia: 'emergência',
  urgencia: 'urgência',
  historico: 'histórico',
  familia: 'família',
  ferias: 'férias',
  inicio: 'início',
  numero: 'número',
  codigo: 'código',
  estara: 'estará',
  estao: 'estão',
  licenca: 'licença',
  msm: 'mesmo',
  tava: 'estava',
  tavam: 'estavam',
  tamo: 'estamos',
  agr: 'agora',
  pfv: 'por favor',
  kd: 'cadê',
  naum: 'não',
  tô: 'estou',
  farmacia: 'farmácia',
};

const spanish: Replacements = {
  q: 'que',
  xq: 'porque',
  pq: 'porque',
  tb: 'también',
  tmb: 'también',
  tambien: 'también',
  porfa: 'por favor',
  d: 'de',
  despues: 'después',
  dia: 'día',
  dias: 'días',
  medico: 'médico',
  medica: 'médica',
  analisis: 'análisis',
  ecografia: 'ecografía',
  presion: 'presión',
  informacion: 'información',
  atencion: 'atención',
  cancelacion: 'cancelación',
  reprogramacion: 'reprogramación',
  estomago: 'estómago',
  nauseas: 'náuseas',
  sintoma: 'síntoma',
  sintomas: 'síntomas',
  aqui: 'aquí',
  clinica: 'clínica',
  telefono: 'teléfono',
  direccion: 'dirección',
  proxima: 'próxima',
  proximo: 'próximo',
  ultimo: 'último',
  sabado: 'sábado',
  miercoles: 'miércoles',
  corazon: 'corazón',
  vision: 'visión',
  oido: 'oído',
  todavia: 'todavía',
  quizas: 'quizás',
  manana: 'mañana',
};

const english: Replacements = {
  u: 'you',
  ur: 'your',
  pls: 'please',
  plz: 'please',
  thx: 'thanks',
  appt: 'appointment',
  appts: 'appointments',
  tmrw: 'tomorrow',
  im: "I'm",
  dont: "don't",
  cant: "can't",
  didnt: "didn't",
  doesnt: "doesn't",
  isnt: "isn't",
  doc: 'doctor',
};

const replacements: Record<TranslationLanguage, Replacements> = { pt: portuguese, es: spanish, en: english };

const ESTOU_CONTEXT =
  'bem|mal|doente|gripad[oa]|cansad[oa]|melhor|pior|com|sem|aqui|indo|chegando|esperando|atrasad[oa]|preocupad[oa]|grávida|gravida|passando|sentindo|precisando|tomando|saindo|em|no|na';

const FIRST_PERSON_SINGULAR = 'quero|posso|sei|consigo|preciso|gosto|vou|tenho|aguento|lembro|entendo|acho';
const FIRST_PERSON_PLURAL = 'queremos|podemos|sabemos|conseguimos|precisamos|gostamos|vamos|temos';
const CLAUSE_END = '(?=\\s*(?:[.,;:!?…]|$))';
const ellipticalNegation = (verbs: string) => new RegExp(`([,;]\\s*)(não\\s+(?:${verbs})${CLAUSE_END})`, 'giu');

const contextRules: Record<TranslationLanguage, [RegExp, string][]> = {
  pt: [
    [ellipticalNegation(FIRST_PERSON_SINGULAR), '$1eu $2'],
    [ellipticalNegation(FIRST_PERSON_PLURAL), '$1nós $2'],
    [new RegExp(`${WORD_START}to\\s+(?=(?:${ESTOU_CONTEXT})(?!\\p{L}))`, 'giu'), 'estou '],
    [/((?:\d+\s+de|em|de|mês de)\s+)marco(?!\p{L})/giu, '$1março'],
    [/((?:de|pela|da|na|amanhã de|hoje de|essa|esta)\s+)manha(?!\p{L})/giu, '$1manhã'],
    [/(?<!\p{L})(\p{Ll}{2,})coes(?!\p{L})/gu, '$1ções'],
    [/(?<!\p{L})(\p{Ll}{2,})cao(?!\p{L})/gu, '$1ção'],
    [/(?<!\p{L})(\p{Ll}{3,})sao(?!\p{L})/gu, '$1são'],
    [/(?<!\p{L})(\p{Ll}{2,})encia(s?)(?!\p{L})/gu, '$1ência$2'],
    [/(?<!\p{L})(\p{Ll}{2,})ancia(s?)(?!\p{L})/gu, '$1ância$2'],
    [/(?<!\p{L})(\p{Ll}{3,})avel(?!\p{L})/gu, '$1ável'],
    [/(?<!\p{L})(\p{Ll}{3,})ivel(?!\p{L})/gu, '$1ível'],
    [/(?<!\p{L})(\p{Ll}*[^\P{Ll}aeiouãáéíóú])ao(?!\p{L})/gu, '$1ão'],
  ],
  es: [
    [/(?<!\p{L})(\p{Ll}{2,})cion(?!\p{L})/gu, '$1ción'],
    [/(?<!\p{L})(\p{Ll}{2,})sion(?!\p{L})/gu, '$1sión'],
  ],
  en: [],
};

const exactReplacements: Record<TranslationLanguage, Replacements> = {
  pt: { HAS: 'hipertensão arterial', DM: 'diabetes mellitus', DM2: 'diabetes mellitus tipo 2' },
  es: { HTA: 'hipertensión arterial' },
  en: {},
};

const slashAbbreviations: Record<TranslationLanguage, Replacements> = {
  pt: { 'p/': 'para', 'c/': 'com', 's/': 'sem' },
  es: { 'c/': 'con', 's/': 'sin' },
  en: { 'w/': 'with', 'w/o': 'without' },
};

function pattern(keys: string[], flags: string): RegExp | null {
  if (keys.length === 0) return null;
  const alternatives = [...keys].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return new RegExp(`${WORD_START}(?:${alternatives.join('|')})(?![\\p{L}\\p{N}/])`, flags);
}

const SLASH_END = '(?=\\s|$)';
const LETTER_NAMES = /(?:vitamina|vitamin|hepatite|hepatitis|tipo|type|grupo|group)\s+$/iu;

function keepsWord(match: string, offset: number, text: string): boolean {
  if (isUppercaseWord(match)) return true;
  return match.length === 1 && (match !== match.toLowerCase() || LETTER_NAMES.test(text.slice(0, offset)));
}

export function normalizeForTranslation(text: string, language: TranslationLanguage): string {
  let result = text;
  const exact = exactReplacements[language];
  const exactPattern = pattern(Object.keys(exact), 'gu');
  if (exactPattern) result = result.replace(exactPattern, (match) => exact[match] ?? match);
  const slashes = slashAbbreviations[language];
  const slashKeys = Object.keys(slashes).sort((a, b) => b.length - a.length).map(escapeRegExp);
  if (slashKeys.length > 0) {
    const slashPattern = new RegExp(`${WORD_START}(?:${slashKeys.join('|')})${SLASH_END}`, 'giu');
    result = result.replace(slashPattern, (match) => capitalizeLike(match, slashes[match.toLowerCase()] ?? match));
  }
  const words = replacements[language];
  const wordPattern = pattern(Object.keys(words), 'giu');
  if (wordPattern) {
    result = result.replace(wordPattern, (match: string, offset: number, whole: string) =>
      keepsWord(match, offset, whole) ? match : capitalizeLike(match, words[match.toLowerCase()] ?? match),
    );
  }
  for (const [rule, replacement] of contextRules[language]) result = result.replace(rule, replacement);
  return result;
}
