import type { Locale } from '../../lib/locale.js';

export type AnalyteNames = Record<Locale, readonly [string, ...string[]]>;

interface Analyte {
  names: AnalyteNames;
  about: Record<Locale, string>;
}

const redCells = {
  pt: 'São os glóbulos vermelhos. Levam o oxigênio dos pulmões para o resto do corpo.',
  en: 'These are the red blood cells. They carry oxygen from the lungs to the rest of the body.',
};

const analytes: readonly Analyte[] = [
  { names: { pt: ['Hemácias'], en: ['Red blood cells', 'RBC'] }, about: redCells },
  { names: { pt: ['Eritrócitos'], en: ['Erythrocytes'] }, about: redCells },
  {
    names: { pt: ['Hemoglobina'], en: ['Hemoglobin'] },
    about: {
      pt: 'Proteína dentro dos glóbulos vermelhos que carrega o oxigênio. Quando está baixa, pode indicar anemia.',
      en: 'Protein inside the red blood cells that carries oxygen. When it is low, it may point to anemia.',
    },
  },
  {
    names: { pt: ['Hematócrito'], en: ['Hematocrit'] },
    about: {
      pt: 'Mostra quanto do volume do sangue é formado por glóbulos vermelhos. Ajuda a avaliar anemia e hidratação.',
      en: 'Shows how much of the blood volume is made of red blood cells. Helps to assess anemia and hydration.',
    },
  },
  {
    names: { pt: ['VCM'], en: ['MCV'] },
    about: {
      pt: 'Volume corpuscular médio: o tamanho médio dos glóbulos vermelhos.',
      en: 'Mean corpuscular volume: the average size of the red blood cells.',
    },
  },
  {
    names: { pt: ['HCM'], en: ['MCH'] },
    about: {
      pt: 'Hemoglobina corpuscular média: quanto de hemoglobina há, em média, em cada glóbulo vermelho.',
      en: 'Mean corpuscular hemoglobin: how much hemoglobin there is, on average, in each red blood cell.',
    },
  },
  {
    names: { pt: ['CHCM'], en: ['MCHC'] },
    about: {
      pt: 'Concentração de hemoglobina dentro dos glóbulos vermelhos.',
      en: 'Concentration of hemoglobin inside the red blood cells.',
    },
  },
  {
    names: { pt: ['RDW'], en: ['RDW'] },
    about: {
      pt: 'Mostra se os glóbulos vermelhos têm tamanhos parecidos ou muito diferentes entre si.',
      en: 'Shows whether the red blood cells have similar sizes or very different ones.',
    },
  },
  {
    names: { pt: ['Leucócitos'], en: ['White blood cells', 'Leukocytes', 'WBC'] },
    about: {
      pt: 'São os glóbulos brancos, as células de defesa do corpo. Costumam subir em infecções e inflamações.',
      en: 'These are the white blood cells, the body’s defense cells. They usually rise in infections and inflammation.',
    },
  },
  {
    names: { pt: ['Neutrófilos'], en: ['Neutrophils'] },
    about: {
      pt: 'Glóbulos brancos que combatem principalmente infecções por bactérias.',
      en: 'White blood cells that mainly fight bacterial infections.',
    },
  },
  {
    names: { pt: ['Linfócitos'], en: ['Lymphocytes'] },
    about: {
      pt: 'Glóbulos brancos ligados à defesa contra vírus e à memória do sistema imune.',
      en: 'White blood cells linked to the defense against viruses and to the memory of the immune system.',
    },
  },
  {
    names: { pt: ['Monócitos'], en: ['Monocytes'] },
    about: {
      pt: 'Glóbulos brancos que limpam células mortas e ajudam a combater infecções.',
      en: 'White blood cells that clear dead cells and help to fight infections.',
    },
  },
  {
    names: { pt: ['Eosinófilos'], en: ['Eosinophils'] },
    about: {
      pt: 'Glóbulos brancos que aumentam em alergias e em algumas infecções por parasitas.',
      en: 'White blood cells that rise in allergies and in some parasitic infections.',
    },
  },
  {
    names: { pt: ['Basófilos'], en: ['Basophils'] },
    about: {
      pt: 'Glóbulos brancos raros, ligados a reações alérgicas e inflamatórias.',
      en: 'Rare white blood cells, linked to allergic and inflammatory reactions.',
    },
  },
  {
    names: { pt: ['Plaquetas'], en: ['Platelets'] },
    about: {
      pt: 'Pedacinhos de células que ajudam o sangue a coagular e a fechar ferimentos.',
      en: 'Small cell fragments that help the blood to clot and wounds to close.',
    },
  },
  {
    names: { pt: ['VPM'], en: ['MPV'] },
    about: {
      pt: 'Volume plaquetário médio: o tamanho médio das plaquetas.',
      en: 'Mean platelet volume: the average size of the platelets.',
    },
  },
  {
    names: { pt: ['Glicose em jejum'], en: ['Fasting glucose', 'Fasting blood glucose'] },
    about: {
      pt: 'Quantidade de açúcar no sangue depois de algumas horas sem comer. Ajuda a avaliar o diabetes.',
      en: 'Amount of sugar in the blood after a few hours without eating. Helps to assess diabetes.',
    },
  },
  {
    names: { pt: ['Glicose'], en: ['Glucose', 'Blood glucose'] },
    about: {
      pt: 'Quantidade de açúcar no sangue. Ajuda a avaliar o diabetes.',
      en: 'Amount of sugar in the blood. Helps to assess diabetes.',
    },
  },
  {
    names: { pt: ['Hemoglobina glicada'], en: ['Glycated hemoglobin', 'Hemoglobin A1c', 'HbA1c'] },
    about: {
      pt: 'Mostra a média do açúcar no sangue nos últimos 2 a 3 meses.',
      en: 'Shows the average blood sugar over the last 2 to 3 months.',
    },
  },
  {
    names: { pt: ['Colesterol total'], en: ['Total cholesterol'] },
    about: {
      pt: 'Soma das gorduras de colesterol no sangue. Em excesso, aumenta o risco para o coração.',
      en: 'Sum of the cholesterol fats in the blood. In excess, it raises the risk for the heart.',
    },
  },
  {
    names: { pt: ['HDL'], en: ['HDL'] },
    about: {
      pt: 'O chamado colesterol bom, que ajuda a retirar o excesso de gordura dos vasos.',
      en: 'The so-called good cholesterol, which helps to remove excess fat from the blood vessels.',
    },
  },
  {
    names: { pt: ['LDL'], en: ['LDL'] },
    about: {
      pt: 'O chamado colesterol ruim. Em excesso, se acumula nas paredes dos vasos.',
      en: 'The so-called bad cholesterol. In excess, it builds up in the walls of the blood vessels.',
    },
  },
  {
    names: { pt: ['Triglicerídeos'], en: ['Triglycerides'] },
    about: {
      pt: 'Tipo de gordura no sangue que sobe com açúcar, álcool e alimentação gordurosa.',
      en: 'Type of fat in the blood that rises with sugar, alcohol and fatty food.',
    },
  },
  {
    names: { pt: ['Creatinina'], en: ['Creatinine'] },
    about: {
      pt: 'Resíduo dos músculos eliminado pelos rins. Ajuda a avaliar como os rins estão funcionando.',
      en: 'Muscle waste removed by the kidneys. Helps to assess how well the kidneys are working.',
    },
  },
  {
    names: { pt: ['Ureia'], en: ['Urea'] },
    about: {
      pt: 'Resíduo das proteínas eliminado pelos rins. Também ajuda a avaliar os rins.',
      en: 'Protein waste removed by the kidneys. It also helps to assess the kidneys.',
    },
  },
  {
    names: { pt: ['TSH'], en: ['TSH'] },
    about: {
      pt: 'Hormônio que controla a tireoide. Alterado, pode indicar tireoide lenta ou acelerada.',
      en: 'Hormone that controls the thyroid. When abnormal, it may point to a slow or overactive thyroid.',
    },
  },
  {
    names: { pt: ['T4 livre'], en: ['Free T4'] },
    about: {
      pt: 'Hormônio produzido pela tireoide, que regula o metabolismo do corpo.',
      en: 'Hormone made by the thyroid that regulates the body’s metabolism.',
    },
  },
];

export const analyteNames: readonly AnalyteNames[] = analytes.map((analyte) => analyte.names);

const keyOf = (name: string) =>
  name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

interface KnownName {
  analyte: Analyte;
  locale: Locale;
}

const byName = new Map<string, KnownName>(
  analytes.flatMap((analyte) =>
    (Object.entries(analyte.names) as [Locale, readonly string[]][]).flatMap(([locale, names]) =>
      names.map((name): [string, KnownName] => [keyOf(name), { analyte, locale }]),
    ),
  ),
);

export interface KnownItem {
  name: string;
  about: string;
}

export function knownItem(name: string, locale: Locale): KnownItem | null {
  const known = byName.get(keyOf(name));
  if (!known) return null;
  const { analyte } = known;
  return { name: known.locale === locale ? name : analyte.names[locale][0], about: analyte.about[locale] };
}
