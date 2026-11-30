export type CanonicalUnit =
  | "piece"
  | "packet"
  | "box"
  | "g"
  | "kg"
  | "mL"
  | "L"
  | "cm"
  | "m";

export type MeasurementDimension = "COUNT" | "MASS" | "VOLUME" | "LENGTH";

const UNIT_ALIASES = new Map<string, { unit: CanonicalUnit; dimension: MeasurementDimension }>([
  // COUNT
  ["piece", { unit: "piece", dimension: "COUNT" }],
  ["pieces", { unit: "piece", dimension: "COUNT" }],
  ["pc", { unit: "piece", dimension: "COUNT" }],
  ["pcs", { unit: "piece", dimension: "COUNT" }],
  ["item", { unit: "piece", dimension: "COUNT" }],
  ["items", { unit: "piece", dimension: "COUNT" }],
  ["nag", { unit: "piece", dimension: "COUNT" }],
  ["पीस", { unit: "piece", dimension: "COUNT" }],
  ["पीसेस", { unit: "piece", dimension: "COUNT" }],
  ["नग", { unit: "piece", dimension: "COUNT" }],

  ["packet", { unit: "packet", dimension: "COUNT" }],
  ["packets", { unit: "packet", dimension: "COUNT" }],
  ["pack", { unit: "packet", dimension: "COUNT" }],
  ["packs", { unit: "packet", dimension: "COUNT" }],
  ["pkt", { unit: "packet", dimension: "COUNT" }],
  ["pkts", { unit: "packet", dimension: "COUNT" }],
  ["पैकेट", { unit: "packet", dimension: "COUNT" }],
  ["पैकेट्स", { unit: "packet", dimension: "COUNT" }],
  ["पैक", { unit: "packet", dimension: "COUNT" }],
  ["पैक्स", { unit: "packet", dimension: "COUNT" }],

  ["box", { unit: "box", dimension: "COUNT" }],
  ["boxes", { unit: "box", dimension: "COUNT" }],
  ["dabba", { unit: "box", dimension: "COUNT" }],
  ["dabbe", { unit: "box", dimension: "COUNT" }],
  ["dibba", { unit: "box", dimension: "COUNT" }],
  ["dibbe", { unit: "box", dimension: "COUNT" }],
  ["डब्बा", { unit: "box", dimension: "COUNT" }],
  ["डब्बे", { unit: "box", dimension: "COUNT" }],
  ["डिब्बा", { unit: "box", dimension: "COUNT" }],
  ["डिब्बे", { unit: "box", dimension: "COUNT" }],
  ["बॉक्स", { unit: "box", dimension: "COUNT" }],
  ["बॉक्सेस", { unit: "box", dimension: "COUNT" }],

  ["bottle", { unit: "piece", dimension: "COUNT" }],
  ["bottles", { unit: "piece", dimension: "COUNT" }],
  ["बोतल", { unit: "piece", dimension: "COUNT" }],
  ["बोतलें", { unit: "piece", dimension: "COUNT" }],
  ["बॉटल", { unit: "piece", dimension: "COUNT" }],
  ["बॉटल्स", { unit: "piece", dimension: "COUNT" }],

  // MASS
  ["g", { unit: "g", dimension: "MASS" }],
  ["gm", { unit: "g", dimension: "MASS" }],
  ["gms", { unit: "g", dimension: "MASS" }],
  ["gram", { unit: "g", dimension: "MASS" }],
  ["grams", { unit: "g", dimension: "MASS" }],
  ["ग्राम", { unit: "g", dimension: "MASS" }],
  ["ग्राम्स", { unit: "g", dimension: "MASS" }],
  ["ग्रामस", { unit: "g", dimension: "MASS" }],

  ["kg", { unit: "kg", dimension: "MASS" }],
  ["kgs", { unit: "kg", dimension: "MASS" }],
  ["kilo", { unit: "kg", dimension: "MASS" }],
  ["kilos", { unit: "kg", dimension: "MASS" }],
  ["kilogram", { unit: "kg", dimension: "MASS" }],
  ["kilograms", { unit: "kg", dimension: "MASS" }],
  ["किलो", { unit: "kg", dimension: "MASS" }],
  ["किलों", { unit: "kg", dimension: "MASS" }],
  ["किलोग्राम", { unit: "kg", dimension: "MASS" }],

  // VOLUME
  ["ml", { unit: "mL", dimension: "VOLUME" }],
  ["millilitre", { unit: "mL", dimension: "VOLUME" }],
  ["millilitres", { unit: "mL", dimension: "VOLUME" }],
  ["milliliter", { unit: "mL", dimension: "VOLUME" }],
  ["milliliters", { unit: "mL", dimension: "VOLUME" }],
  ["मिली", { unit: "mL", dimension: "VOLUME" }],
  ["मिलीलीटर", { unit: "mL", dimension: "VOLUME" }],
  ["मिलीलीटर्स", { unit: "mL", dimension: "VOLUME" }],

  ["l", { unit: "L", dimension: "VOLUME" }],
  ["ltr", { unit: "L", dimension: "VOLUME" }],
  ["ltrs", { unit: "L", dimension: "VOLUME" }],
  ["litre", { unit: "L", dimension: "VOLUME" }],
  ["litres", { unit: "L", dimension: "VOLUME" }],
  ["liter", { unit: "L", dimension: "VOLUME" }],
  ["liters", { unit: "L", dimension: "VOLUME" }],
  ["लीटर", { unit: "L", dimension: "VOLUME" }],
  ["लिटर", { unit: "L", dimension: "VOLUME" }],
  ["लीटर्स", { unit: "L", dimension: "VOLUME" }],

  // LENGTH
  ["cm", { unit: "cm", dimension: "LENGTH" }],
  ["centimetre", { unit: "cm", dimension: "LENGTH" }],
  ["centimetres", { unit: "cm", dimension: "LENGTH" }],
  ["centimeter", { unit: "cm", dimension: "LENGTH" }],
  ["centimeters", { unit: "cm", dimension: "LENGTH" }],
  ["सेमी", { unit: "cm", dimension: "LENGTH" }],
  ["सेंटीमीटर", { unit: "cm", dimension: "LENGTH" }],

  ["m", { unit: "m", dimension: "LENGTH" }],
  ["mtr", { unit: "m", dimension: "LENGTH" }],
  ["mtrs", { unit: "m", dimension: "LENGTH" }],
  ["metre", { unit: "m", dimension: "LENGTH" }],
  ["metres", { unit: "m", dimension: "LENGTH" }],
  ["meter", { unit: "m", dimension: "LENGTH" }],
  ["meters", { unit: "m", dimension: "LENGTH" }],
  ["मीटर", { unit: "m", dimension: "LENGTH" }],
  ["मीटर्स", { unit: "m", dimension: "LENGTH" }],
]);

export function parseUnitToken(token: string): CanonicalUnit | undefined {
  return UNIT_ALIASES.get(token.toLowerCase())?.unit;
}

export function unitDimension(unit: string): MeasurementDimension | undefined {
  return UNIT_ALIASES.get(unit.toLowerCase())?.dimension;
}
