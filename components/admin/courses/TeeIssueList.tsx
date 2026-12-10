const GENDER_LABEL: Record<string, string> = {
  men: "Men's",
  women: "Women's",
};

export function genderLabel(gender: string): string {
  return GENDER_LABEL[gender] ?? gender;
}
