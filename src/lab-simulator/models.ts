import type { ExamKind } from '../database/schema/catalog.js';
import type { resultFlags } from '../database/schema/exam-results.js';
import { MINUTE } from '../lib/time.js';
import type { ResultInput, Worklist } from '../modules/lab-integration/lab-integration.model.js';

type Random = () => number;
type Content = Pick<ResultInput, 'items'> | Pick<ResultInput, 'report'>;

interface Analyte {
  name: string;
  unit: string;
  decimals: number;
  min: number;
  max: number;
  low?: number;
  high?: number;
  criticalLow?: number;
  criticalHigh?: number;
}

interface Finding {
  normal: string;
  altered: string;
  impression: string;
}

interface Qualitative {
  name: string;
  normal: string;
  altered: string;
  referenceRange: string;
}

type Model =
  | { kind: 'lab'; analytes: Analyte[]; qualitative?: Qualitative[] }
  | { kind: 'imaging'; title: string; findings: Finding[] };

const ALTERED_CHANCE = 0.2;
const AMENDMENT_NOTE = 'Adendo: laudo revisado pelo médico responsável, sem mudança na impressão diagnóstica.';
const REVIEW_ITEM = {
  name: 'Observação',
  value: 'Resultado revisado',
  unit: null,
  referenceRange: null,
  flag: 'normal',
} as const;

const genericModels: Record<ExamKind, Model> = {
  lab: {
    kind: 'lab',
    analytes: [
      { name: 'Valor principal', unit: 'U/L', decimals: 1, min: 8, max: 60, low: 10, high: 50 },
      { name: 'Valor complementar', unit: 'mg/dL', decimals: 1, min: 0.5, max: 2, low: 0.6, high: 1.7 },
    ],
  },
  imaging: {
    kind: 'imaging',
    title: 'LAUDO DE EXAME DE IMAGEM',
    findings: [
      {
        normal: 'Estruturas avaliadas de aspecto habitual, sem alterações significativas.',
        altered: 'Área focal de aspecto alterado, de pequenas dimensões.',
        impression: 'alteração focal inespecífica, a correlacionar com a clínica',
      },
      {
        normal: 'Ausência de coleções ou massas.',
        altered: 'Imagem nodular de contornos regulares, medindo 0,7 cm.',
        impression: 'nódulo de pequenas dimensões, sugerindo acompanhamento',
      },
      {
        normal: 'Demais estruturas sem particularidades.',
        altered: 'Sinais discretos de alterações degenerativas.',
        impression: 'alterações degenerativas discretas',
      },
    ],
  },
};

const models: Record<string, Model> = {
  hemograma: {
    kind: 'lab',
    analytes: [
      { name: 'Hemoglobina', unit: 'g/dL', decimals: 1, min: 10.5, max: 17, low: 12, high: 16, criticalLow: 7 },
      { name: 'Hematócrito', unit: '%', decimals: 1, min: 32, max: 50, low: 36, high: 46, criticalLow: 20 },
      {
        name: 'Leucócitos',
        unit: '/mm³',
        decimals: 0,
        min: 3000,
        max: 13000,
        low: 4000,
        high: 11000,
        criticalLow: 2000,
        criticalHigh: 30000,
      },
      {
        name: 'Plaquetas',
        unit: '/mm³',
        decimals: 0,
        min: 120000,
        max: 480000,
        low: 150000,
        high: 450000,
        criticalLow: 50000,
      },
    ],
  },
  glicemia: {
    kind: 'lab',
    analytes: [
      {
        name: 'Glicose em jejum',
        unit: 'mg/dL',
        decimals: 0,
        min: 45,
        max: 130,
        low: 70,
        high: 99,
        criticalLow: 50,
        criticalHigh: 400,
      },
    ],
  },
  colesterol: {
    kind: 'lab',
    analytes: [
      { name: 'Colesterol total', unit: 'mg/dL', decimals: 0, min: 140, max: 240, high: 189 },
      { name: 'HDL', unit: 'mg/dL', decimals: 0, min: 30, max: 75, low: 40 },
      { name: 'LDL', unit: 'mg/dL', decimals: 0, min: 70, max: 170, high: 129 },
      { name: 'Triglicerídeos', unit: 'mg/dL', decimals: 0, min: 70, max: 220, high: 149, criticalHigh: 1000 },
    ],
  },
  vitamina_d: {
    kind: 'lab',
    analytes: [{ name: '25-hidroxivitamina D', unit: 'ng/mL', decimals: 1, min: 12, max: 75, low: 30, high: 60 }],
  },
  psa: {
    kind: 'lab',
    analytes: [
      { name: 'PSA total', unit: 'ng/mL', decimals: 2, min: 0.3, max: 6.5, high: 4 },
      { name: 'PSA livre', unit: 'ng/mL', decimals: 2, min: 0.1, max: 1.5, high: 1 },
    ],
  },
  creatinina: {
    kind: 'lab',
    analytes: [
      { name: 'Creatinina', unit: 'mg/dL', decimals: 2, min: 0.5, max: 1.6, low: 0.6, high: 1.2, criticalHigh: 4 },
      { name: 'Ureia', unit: 'mg/dL', decimals: 0, min: 12, max: 60, low: 15, high: 45 },
    ],
  },
  ferritina: {
    kind: 'lab',
    analytes: [
      { name: 'Ferritina', unit: 'ng/mL', decimals: 0, min: 8, max: 420, low: 20, high: 300 },
      { name: 'Ferro sérico', unit: 'µg/dL', decimals: 0, min: 30, max: 190, low: 50, high: 170 },
    ],
  },
  transaminases: {
    kind: 'lab',
    analytes: [
      { name: 'TGO (AST)', unit: 'U/L', decimals: 0, min: 12, max: 90, high: 40, criticalHigh: 1000 },
      { name: 'TGP (ALT)', unit: 'U/L', decimals: 0, min: 10, max: 100, high: 41, criticalHigh: 1000 },
    ],
  },
  urina_tipo_1: {
    kind: 'lab',
    analytes: [
      { name: 'Densidade', unit: 'g/mL', decimals: 3, min: 1.003, max: 1.035, low: 1.005, high: 1.03 },
      { name: 'pH', unit: 'pH', decimals: 1, min: 4.5, max: 8.5, low: 5, high: 8 },
    ],
    qualitative: [
      { name: 'Cor', normal: 'Amarelo-citrino', altered: 'Amarelo-escuro', referenceRange: 'Amarelo-citrino' },
      { name: 'Aspecto', normal: 'Límpido', altered: 'Turvo', referenceRange: 'Límpido' },
      { name: 'Proteínas', normal: 'Ausentes', altered: 'Traços', referenceRange: 'Ausentes' },
      { name: 'Glicose', normal: 'Ausente', altered: 'Presente', referenceRange: 'Ausente' },
      { name: 'Nitrito', normal: 'Negativo', altered: 'Positivo', referenceRange: 'Negativo' },
    ],
  },
  urocultura: {
    kind: 'lab',
    analytes: [],
    qualitative: [
      {
        name: 'Cultura de urina',
        normal: 'Sem crescimento bacteriano',
        altered: 'Crescimento >100.000 UFC/mL',
        referenceRange: 'Sem crescimento bacteriano',
      },
    ],
  },
  papanicolau: {
    kind: 'lab',
    analytes: [],
    qualitative: [
      { name: 'Amostra', normal: 'Satisfatória', altered: 'Satisfatória, com limitações', referenceRange: 'Satisfatória' },
      {
        name: 'Citologia',
        normal: 'Negativo para lesão ou malignidade',
        altered: 'Atipia de significado indeterminado',
        referenceRange: 'Negativo para lesão ou malignidade',
      },
      {
        name: 'Flora vaginal',
        normal: 'Lactobacilos',
        altered: 'Flora mista, com cocos e bacilos',
        referenceRange: 'Lactobacilos',
      },
    ],
  },
  ultrassom_tireoide: {
    kind: 'imaging',
    title: 'ULTRASSONOGRAFIA DE TIREOIDE',
    findings: [
      {
        normal: 'Glândula tireoide de dimensões normais, contornos regulares e ecotextura homogênea.',
        altered: 'Glândula tireoide com ecotextura heterogênea difusa.',
        impression: 'alteração difusa da ecotextura da tireoide',
      },
      {
        normal: 'Lobo direito sem nódulos ou cistos.',
        altered: 'Lobo direito com nódulo sólido hipoecogênico de 0,9 cm.',
        impression: 'nódulo no lobo direito, a correlacionar com a clínica',
      },
      {
        normal: 'Lobo esquerdo sem nódulos ou cistos.',
        altered: 'Lobo esquerdo com imagem cística de paredes finas, medindo 0,6 cm.',
        impression: 'cisto coloide no lobo esquerdo',
      },
      {
        normal: 'Istmo de espessura normal e ausência de linfonodomegalias cervicais.',
        altered: 'Linfonodo cervical de aspecto reacional, com 1,1 cm no maior eixo.',
        impression: 'linfonodo cervical de aspecto reacional',
      },
    ],
  },
  ressonancia_joelho: {
    kind: 'imaging',
    title: 'RESSONÂNCIA MAGNÉTICA DO JOELHO',
    findings: [
      {
        normal: 'Meniscos medial e lateral com morfologia e sinal preservados.',
        altered: 'Corno posterior do menisco medial com hipersinal linear que atinge a superfície articular.',
        impression: 'lesão degenerativa do menisco medial',
      },
      {
        normal: 'Ligamentos cruzados e colaterais íntegros.',
        altered: 'Ligamento cruzado anterior com espessamento e sinal heterogêneo.',
        impression: 'lesão parcial do ligamento cruzado anterior',
      },
      {
        normal: 'Cartilagem articular com espessura e sinal normais.',
        altered: 'Afilamento da cartilagem do compartimento medial.',
        impression: 'condropatia do compartimento medial',
      },
      {
        normal: 'Ausência de derrame articular significativo.',
        altered: 'Derrame articular de moderada quantidade.',
        impression: 'derrame articular',
      },
    ],
  },
  eletroencefalograma: {
    kind: 'imaging',
    title: 'ELETROENCEFALOGRAMA DE ROTINA',
    findings: [
      {
        normal: 'Atividade de base com ritmo alfa posterior de 10 Hz, simétrico e reativo à abertura ocular.',
        altered: 'Atividade de base com lentificação difusa discreta.',
        impression: 'lentificação difusa discreta da atividade de base',
      },
      {
        normal: 'Ausência de atividade epileptiforme durante o registro.',
        altered: 'Ondas agudas isoladas em região temporal esquerda.',
        impression: 'atividade epileptiforme focal temporal esquerda',
      },
      {
        normal: 'Hiperventilação sem alterações.',
        altered: 'Hiperventilação com lentificação generalizada transitória.',
        impression: 'resposta exacerbada à hiperventilação',
      },
      {
        normal: 'Fotoestimulação intermitente sem respostas anormais.',
        altered: 'Fotoestimulação com resposta fotoparoxística discreta.',
        impression: 'resposta fotoparoxística discreta',
      },
    ],
  },
  ultrassom: {
    kind: 'imaging',
    title: 'ULTRASSONOGRAFIA DE ABDOME TOTAL',
    findings: [
      {
        normal: 'Fígado de dimensões normais, contornos regulares e ecotextura homogênea.',
        altered: 'Fígado de dimensões normais, com aumento difuso da ecogenicidade.',
        impression: 'esteatose hepática leve',
      },
      {
        normal: 'Vesícula biliar normodistendida, de paredes finas, sem cálculos.',
        altered: 'Vesícula biliar com imagem ecogênica móvel de 0,8 cm, com sombra acústica posterior.',
        impression: 'colelitíase',
      },
      {
        normal: 'Rins de forma, dimensões e ecogenicidade normais, sem dilatação das vias excretoras.',
        altered: 'Rim direito com imagem anecoica de paredes finas, medindo 1,5 cm.',
        impression: 'cisto renal simples à direita',
      },
      {
        normal: 'Baço e pâncreas sem alterações.',
        altered: 'Baço discretamente aumentado, com 13,5 cm no maior eixo.',
        impression: 'esplenomegalia discreta',
      },
    ],
  },
  raio_x: {
    kind: 'imaging',
    title: 'RADIOGRAFIA DE TÓRAX (PA E PERFIL)',
    findings: [
      {
        normal: 'Campos pulmonares sem opacidades.',
        altered: 'Opacidade focal no lobo inferior direito.',
        impression: 'opacidade em base direita, a correlacionar com a clínica',
      },
      {
        normal: 'Seios costofrênicos livres.',
        altered: 'Velamento do seio costofrênico esquerdo.',
        impression: 'pequeno derrame pleural à esquerda',
      },
      {
        normal: 'Área cardíaca dentro dos limites da normalidade.',
        altered: 'Índice cardiotorácico aumentado.',
        impression: 'aumento da área cardíaca',
      },
      {
        normal: 'Estruturas ósseas sem alterações.',
        altered: 'Osteófitos marginais em corpos vertebrais torácicos.',
        impression: 'alterações degenerativas da coluna torácica',
      },
    ],
  },
};

function seededRandom(seed: string): Random {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ (char.codePointAt(0) ?? 0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const formatNumber = (value: number, decimals: number) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function referenceRangeOf({ low, high, decimals }: Analyte): string {
  if (low !== undefined && high !== undefined) {
    return `${formatNumber(low, decimals)} a ${formatNumber(high, decimals)}`;
  }
  if (high !== undefined) return `até ${formatNumber(high, decimals)}`;
  return `acima de ${formatNumber(low ?? 0, decimals)}`;
}

export function flagOf(analyte: Analyte, value: number): (typeof resultFlags)[number] {
  const { low, high, criticalLow, criticalHigh } = analyte;
  if ((criticalLow !== undefined && value < criticalLow) || (criticalHigh !== undefined && value > criticalHigh)) {
    return 'critical';
  }
  if (low !== undefined && value < low) return 'low';
  if (high !== undefined && value > high) return 'high';
  return 'normal';
}

function itemOf(analyte: Analyte, value: number) {
  return {
    name: analyte.name,
    value,
    unit: analyte.unit,
    referenceRange: referenceRangeOf(analyte),
    flag: flagOf(analyte, value),
  };
}

function textItemOf({ name, normal, altered, referenceRange }: Qualitative, isAltered: boolean) {
  return {
    name,
    value: isAltered ? altered : normal,
    unit: null,
    referenceRange,
    flag: isAltered ? ('high' as const) : ('normal' as const),
  };
}

const round = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;

function contentsOf(model: Model, random: Random): { content: Content; amended: Content } {
  if (model.kind === 'lab') {
    const values = model.analytes.map((analyte) =>
      round(analyte.min + random() * (analyte.max - analyte.min), analyte.decimals),
    );
    const numeric = (bump: number) =>
      model.analytes.map((analyte, index) =>
        itemOf(
          analyte,
          round((values[index] ?? 0) + (index === 0 ? bump : 0) / 10 ** analyte.decimals, analyte.decimals),
        ),
      );
    const textual = (model.qualitative ?? []).map((entry) => textItemOf(entry, random() < ALTERED_CHANCE));
    const reviewed = model.analytes.length > 0 ? [...numeric(1), ...textual] : [...textual, REVIEW_ITEM];
    return { content: { items: [...numeric(0), ...textual] }, amended: { items: reviewed } };
  }
  const altered = model.findings.filter(() => random() < ALTERED_CHANCE);
  const lines = model.findings.map((finding) => `- ${altered.includes(finding) ? finding.altered : finding.normal}`);
  const impression = altered.length
    ? altered.map((finding) => finding.impression).join('; ')
    : 'exame dentro dos limites da normalidade';
  const report = [model.title, '', 'Achados:', ...lines, '', `Impressão: ${impression}.`].join('\n');
  return { content: { report }, amended: { report: `${report}\n\n${AMENDMENT_NOTE}` } };
}

interface Simulation {
  result: ResultInput;
  amendment?: ResultInput;
}

function modelOf(examTypeCode: string, kind: ExamKind): Model {
  const known = models[examTypeCode];
  if (known?.kind === kind) return known;
  const generic = genericModels[kind];
  if (generic.kind !== 'imaging') return generic;
  return { ...generic, title: `LAUDO DE ${examTypeCode.replaceAll('_', ' ').toUpperCase()}` };
}

export function simulationOf(
  { examCode, examTypeCode, kind, startsAt }: Worklist[number],
  now: Date,
  amendChance: number,
  backfill = false,
): Simulation | undefined {
  const random = seededRandom(examCode);
  const readyAt = Date.parse(startsAt) + (60 + Math.floor(random() * 180)) * MINUTE;
  if (!backfill && readyAt > now.getTime()) return undefined;
  const issuedAt = new Date(backfill ? Math.min(readyAt, now.getTime()) : now.getTime()).toISOString();
  const { content, amended } = contentsOf(modelOf(examTypeCode, kind), random);
  const result: ResultInput = { externalId: `SIM-${examCode}`, examCode, status: 'final', issuedAt, ...content };
  if (seededRandom(`${examCode}:amend`)() >= amendChance) return { result };
  return { result, amendment: { ...result, status: 'amended', issuedAt: now.toISOString(), ...amended } };
}
