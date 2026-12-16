// Dicas de alimentação do primeiro ano: refeições e textura por idade; lavar, guardar e congelar.
// Mesmo conteúdo do guia "Alimentação de 6 a 12 meses" do Dr. Francisco e da trilha de
// introdução alimentar. Prazo da geladeira igual ao das receitas: até 2 dias.
import type { Dica } from "./tipos";

const F_MS2019 = "Ministério da Saúde. Guia Alimentar para Crianças Brasileiras Menores de 2 Anos. 2019.";
const F_SBP2024 =
  "Sociedade Brasileira de Pediatria. Manual de Alimentação: orientações para alimentação do lactente ao adolescente, na escola, na gestante, na prevenção de doenças e segurança alimentar, 5ª edição. 2024.";
const F_BLW = "Sociedade Brasileira de Pediatria. A Alimentação Complementar e o Método BLW (Baby-Led Weaning). Guia Prático de Atualização nº 3, 2017.";

export const ALIMENTACAO: Dica[] = [
  {
    id: "al-refeicoes-textura",
    categoria: "alimentacao",
    titulo: "Refeições e textura, de 6 a 12 meses",
    resumo: "Quantas refeições e como deixar a comida em cada idade do primeiro ano.",
    deMeses: 6,
    ateMeses: 12,
    simples: [
      "6 meses: peito à vontade, fruta de manhã, almoço e fruta à tarde. Tudo amassado com garfo, numa papa firme que não escorre da colher.",
      "7 a 8 meses: entra o jantar. Menos amassado, com pedacinhos, e pedaços grandes e macios para pegar com a mão.",
      "9 a 11 meses: as mesmas refeições, perto do horário da família. Comida picada e desfiada, quase a da casa.",
      "12 meses: café da manhã, lanches, almoço e jantar com a família. A comida da casa, cortando o que for grande.",
      "Não espere os dentes: a gengiva amassa comida macia.",
      "Quem decide a quantidade é o bebê. Alimento novo pode precisar de 8 a 10 tentativas, em dias diferentes.",
    ],
    aprofundado: [
      "O Guia Alimentar do Ministério da Saúde e a Sociedade Brasileira de Pediatria orientam que a consistência avance com a idade, porque mastigar se aprende com a prática. Bebê que fica muito tempo só com comida batida ou líquida tem mais dificuldade de aceitar pedaços depois. Por isso nada de liquidificador nem peneira.",
      "Os horários são um ponto de partida. O leite materno continua à vontade, e no começo o bebê come pouco: a comida serve para aprender sabores e texturas. Quem mostra se ele está comendo o suficiente é a curva de crescimento, vista na consulta.",
      "Pedaço para pegar com a mão deve ser grande o bastante para segurar e macio a ponto de desmanchar com uma leve pressão (prove antes). Nada redondo, duro ou em rodela. A SBP recomenda misturar: comida amassada na colher e pedaços macios para o bebê explorar, sem usar só o método BLW.",
    ],
    atencao:
      "Engasga ou vomita em quase toda refeição, perto dos 10 meses ainda só aceita comida batida ou líquida, recusa quase tudo por muitos dias ou perde peso: converse com o pediatra. Engasgo sem som, sem conseguir chorar nem respirar: ligue 192.",
    fontes: [F_MS2019, F_SBP2024, F_BLW],
  },
  {
    id: "al-lavar-guardar-congelar",
    categoria: "alimentacao",
    titulo: "Lavar, guardar e congelar a comida do bebê",
    resumo: "Higiene no preparo e quanto tempo a comida dura na geladeira e no congelador.",
    deMeses: 6,
    ateMeses: 24,
    simples: [
      "Lave as mãos antes de preparar e de dar a comida.",
      "Frutas e verduras: de molho em água com água sanitária própria para alimentos, na medida do rótulo. Depois, enxágue em água corrente.",
      "O que sobrou no prato do bebê vai fora.",
      "O que não foi servido: pote fechado, na geladeira, por até 2 dias.",
      "No congelador: porções sem sal, por até 30 dias. Folhas de salada não congelam bem.",
      "Descongele na geladeira, aqueça bem, mexendo, e não congele de novo.",
    ],
    aprofundado: [
      "A sobra do prato teve contato com a saliva do bebê e estraga rápido, por isso vai fora. Separe a porção dele antes de servir e guarde o resto assim que esfriar, em pote fechado: na geladeira dura até 2 dias; congelado em porções, até 30 dias.",
      "Use água sanitária que traga no rótulo a indicação para alimentos, sem perfume. Em geral é 1 colher de sopa por litro de água, de 10 a 15 minutos de molho; vale o que o rótulo disser. Vinagre não substitui a água sanitária. Enxágue bem em água corrente.",
      "Arroz, feijão, carnes e legumes congelam bem. Descongele na geladeira, não na pia. Aqueça até ficar bem quente, mexa para não sobrar ponto frio ou pelando e prove a temperatura antes de dar. O que já foi descongelado não volta para o congelador.",
    ],
    atencao:
      "Diarreia com sangue, vômito que não para, olhos fundos, choro sem lágrimas ou pouco xixi: procure atendimento no mesmo dia. Bebê muito mole ou difícil de acordar: ligue 192.",
    fontes: [F_MS2019, F_SBP2024],
  },
];
