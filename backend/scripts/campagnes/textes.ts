/**
 * textes.ts — Définition des campagnes email (sujet + corps + CSV par défaut).
 * Le corps est en texte brut ; {{PRENOM}} est remplacé à l'envoi.
 * AUCUN secret ici. Utilisé par _send-campagne.ts.
 */

export interface CampaignDef {
  /** Sujet de l'email (peut contenir {{PRENOM}}). */
  subject: string;
  /** Corps en texte brut (lignes + paragraphes). {{PRENOM}} remplacé à l'envoi. */
  body: string;
  /** CSV par défaut (relatif à la racine du dépôt) si aucun chemin n'est passé en argument. */
  defaultCsv: string;
}

export const CAMPAIGNS: Record<string, CampaignDef> = {
  // CAMPAGNE 1 — retraits en attente
  'campagne-1': {
    subject: 'Konsènan retrè w la',
    defaultCsv: 'exports/campagne-1-retraits-en-attente.csv',
    body: `Bonjou {{PRENOM}},

Nou konnen demann retrè w la pran twòp tan, epi nou eskize nou pou sa.

Retrè w la pa pèdi. Li nan sistèm nan epi lajan w la an sekirite.

N ap trete demann yo youn apre lòt, epi n ap voye yon mesaj ba ou menm jou lajan w la soti.

Si w gen yon kesyon, reponn mesaj sa a — se yon moun k ap reponn ou.

Mèsi pou pasyans ou.

Ekip OZAMAPAY`,
  },

  // CAMPAGNE 2 — recharge bloquée (interruption cartes)
  'campagne-2': {
    subject: 'Mizajou sou kat ou a',
    defaultCsv: 'exports/campagne-3-recharge-bloquee.csv',
    body: `Bonjou {{PRENOM}},

N ap fè yon mizajou enpòtan sou sistèm kat yo ansanm ak patnè bankè nou an.

Pandan tan sa a, ou ka pa rive rechaje kat ou oswa wè nimewo l.

Pa enkyete w : kat ou a an sekirite epi lajan w la pa deplase.

Tout bagay ap fonksyone nòmalman nan dat 7 desanm.

N ap voye yon mesaj ba ou menm jou sèvis la retounen.

Nou eskize nou pou dezagreman an.

Ekip OZAMAPAY`,
  },
};
