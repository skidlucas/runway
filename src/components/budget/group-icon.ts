import type { Html } from "effect/ui/html"
import { Home, Landmark, type IconNode } from "#components/icons"
import { Icon } from "#components/ui"

// Icon shapes from Lucide (ISC license, https://lucide.dev), like ../icons.ts. They live here so
// only the budget page downloads them.
const ShoppingBasket: IconNode = [
  ["path", { d: "m15 11-1 9" }],
  ["path", { d: "m19 11-4-7" }],
  ["path", { d: "M2 11h20" }],
  ["path", { d: "m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4" }],
  ["path", { d: "M4.5 15.5h15" }],
  ["path", { d: "m5 11 4-7" }],
  ["path", { d: "m9 11 1 9" }],
]
const Car: IconNode = [
  [
    "path",
    {
      d: "M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2",
    },
  ],
  ["circle", { cx: "7", cy: "17", r: "2" }],
  ["path", { d: "M9 17h6" }],
  ["circle", { cx: "17", cy: "17", r: "2" }],
]
const HeartPulse: IconNode = [
  [
    "path",
    {
      d: "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5",
    },
  ],
  ["path", { d: "M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27" }],
]
const Ticket: IconNode = [
  ["path", { d: "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" }],
  ["path", { d: "M13 5v2" }],
  ["path", { d: "M13 17v2" }],
  ["path", { d: "M13 11v2" }],
]
const PiggyBank: IconNode = [
  [
    "path",
    {
      d: "M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z",
    },
  ],
  ["path", { d: "M16 10h.01" }],
  ["path", { d: "M2 8v1a2 2 0 0 0 2 2h1" }],
]
const Banknote: IconNode = [
  ["rect", { width: "20", height: "12", x: "2", y: "6", rx: "2" }],
  ["circle", { cx: "12", cy: "12", r: "2" }],
  ["path", { d: "M6 12h.01M18 12h.01" }],
]
const Plane: IconNode = [
  [
    "path",
    {
      d: "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2",
    },
  ],
]
const Baby: IconNode = [
  ["path", { d: "M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5" }],
  ["path", { d: "M15 12h.01" }],
  [
    "path",
    {
      d: "M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1",
    },
  ],
  ["path", { d: "M9 12h.01" }],
]
const PawPrint: IconNode = [
  ["circle", { cx: "11", cy: "4", r: "2" }],
  ["circle", { cx: "18", cy: "8", r: "2" }],
  ["circle", { cx: "20", cy: "16", r: "2" }],
  ["path", { d: "M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045q-.64-2.065-2.7-2.705A3.5 3.5 0 0 1 5.5 10Z" }],
]
const GraduationCap: IconNode = [
  ["path", { d: "M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" }],
  ["path", { d: "M22 10v6" }],
  ["path", { d: "M6 12.5V16a6 3 0 0 0 12 0v-3.5" }],
]
const Gift: IconNode = [
  ["path", { d: "M12 7v14" }],
  ["path", { d: "M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8" }],
  ["path", { d: "M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5" }],
  ["rect", { x: "3", y: "7", width: "18", height: "4", rx: "1" }],
]
const Briefcase: IconNode = [
  ["path", { d: "M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" }],
  ["rect", { width: "20", height: "14", x: "2", y: "6", rx: "2" }],
]
const ReceiptText: IconNode = [
  ["path", { d: "M13 16H8" }],
  ["path", { d: "M14 8H8" }],
  ["path", { d: "M16 12H8" }],
  [
    "path",
    {
      d: "M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z",
    },
  ],
]
const Utensils: IconNode = [
  ["path", { d: "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" }],
  ["path", { d: "M7 2v20" }],
  ["path", { d: "M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7" }],
]
const Shirt: IconNode = [
  [
    "path",
    {
      d: "M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23",
    },
  ],
]
const Tag: IconNode = [
  [
    "path",
    {
      d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
    },
  ],
  ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor" }],
]

/** Beginnings of words, without accents. The first theme found wins, so the narrow ones come first. */
const THEMES: ReadonlyArray<readonly [IconNode, ReadonlyArray<string>]> = [
  [Baby, ["enfant", "bebe", "creche", "nounou", "kid", "child"]],
  [PawPrint, ["animal", "animaux", "chien", "chat", "veterinaire", "pet"]],
  [Plane, ["voyage", "vacance", "travel", "trip", "holiday"]],
  [PiggyBank, ["epargne", "economie", "saving", "investissement", "invest", "projet", "objectif", "livret", "imprevu", "securite"]],
  [Banknote, ["revenu", "salaire", "income", "rentree", "paie"]],
  [Landmark, ["impot", "taxe", "banque", "bank", "credit", "dette", "pret", "tax", "debt"]],
  [ReceiptText, ["facture", "abonnement", "charge", "fixe", "assurance", "bill", "subscription", "obligatoire"]],
  [Home, ["logement", "maison", "appart", "loyer", "habitation", "immobilier", "home", "house", "rent"]],
  [HeartPulse, ["sante", "medical", "medecin", "pharmacie", "health", "sport", "bien-etre"]],
  [Car, ["transport", "voiture", "auto", "moto", "deplacement", "essence", "car"]],
  [GraduationCap, ["etude", "ecole", "scolaire", "formation", "education"]],
  [Gift, ["cadeau", "noel", "anniversaire", "don", "gift"]],
  [Briefcase, ["travail", "pro", "professionnel", "boulot", "work", "entreprise"]],
  [Shirt, ["vetement", "mode", "beaute", "coiffeur", "shopping", "clothes"]],
  [Utensils, ["restaurant", "resto", "repas", "food"]],
  [ShoppingBasket, ["quotidien", "course", "alimentation", "supermarche", "courant", "necessaire", "essentiel", "grocer", "usual", "daily"]],
  [Ticket, ["loisir", "sortie", "plaisir", "fun", "culture", "envie", "extra", "leisure"]],
]

/** Words short enough to start unrelated ones ("don" in "donnees", "car" in "carburant") must match whole. */
const WHOLE_WORD_UP_TO = 4

const wordsOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z-]+/)
    .filter(Boolean)

const themeOf = (name: string) => {
  const words = wordsOf(name)
  return THEMES.find(([, starts]) =>
    starts.some((start) => words.some((word) => (start.length <= WHOLE_WORD_UP_TO ? word === start || word === `${start}s` : word.startsWith(start)))),
  )?.[0]
}

/**
 * The icon of a budget group, guessed from its name, or from its categories when the name says
 * nothing ("Perso"): the theme most of them share. A plain tag otherwise. None for a group whose
 * name already starts with an emoji.
 */
export const groupIcon = (group: { readonly name: string; readonly categories: ReadonlyArray<{ readonly name: string }> }): IconNode | null => {
  if (/^\p{Extended_Pictographic}/u.test(group.name)) return null
  const own = themeOf(group.name)
  if (own) return own
  const votes = new Map<IconNode, number>()
  for (const { name } of group.categories) {
    const theme = themeOf(name)
    if (theme) votes.set(theme, (votes.get(theme) ?? 0) + 1)
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? Tag
}

/** The name of a group in the budget, after its icon. */
export const groupName = <M>(h: Html.H<M>, group: Parameters<typeof groupIcon>[0]) => {
  const icon = groupIcon(group)
  return h.span
    .class("flex min-w-0 items-center gap-2")
    .children(
      icon ? Icon(h, icon, { size: 16, class: "shrink-0 text-accent-fg" }) : null,
      h.span.class("display truncate text-[15px] tracking-[-0.01em] max-md:text-[16px]").attr("title", group.name).children(group.name),
    )
}
