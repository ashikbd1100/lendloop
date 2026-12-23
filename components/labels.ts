export const CATEGORIES = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  other: "Other",
} as const;

export const CONDITIONS = { new: "Like new", good: "Good", worn: "Well used" } as const;

export type Category = keyof typeof CATEGORIES;
export type Condition = keyof typeof CONDITIONS;
