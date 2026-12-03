/**
 * DRY-RUN — RATTRAPAGE des KYC bloqués en PENDING par la collision d'idempotence
 * Sumsub (webhook GREEN jeté comme doublon, cf. fix/sumsub-webhook-idempotence).
 *
 * LECTURE SEULE. N'APPLIQUE RIEN : aucun UPDATE, aucun INSERT, aucun email,
 * aucun solde/transaction touché. Pour CHAQUE KYC PENDING ayant un
 * sumsubApplicantId, interroge l'API de vérification (GET applicant/one) et
 * liste : userId, email, statut en base, résultat RÉEL (GREEN/RED/en cours),
 * et l'action QUI SERAIT proposée. Rien n'est exécuté.
 *
 *   npx ts-node scripts/one-off/_dry-run-sumsub-pending-catchup.ts
 *
 * NB: nécessite SUMSUB_APP_TOKEN/SUMSUB_SECRET_KEY (+ SUMSUB_BASE_URL) pour
 * joindre l'API. Absents d'un environnement → le script liste quand même les
 * candidats depuis la base et marque le résultat API « indisponible ici »
 * (à relancer sur l'env qui porte les clés, ex. staging).
 */
import * as dotenv from 'dotenv';
dotenv.config();
import { PrismaClient } from '@prisma/client';
import { SumsubService } from '../../src/kyc/sumsub.service';

function hasSumsubKeys(): boolean {
  return !!process.env.SUMSUB_APP_TOKEN?.trim() && !!process.env.SUMSUB_SECRET_KEY?.trim();
}

// Lit le verdict depuis la réponse applicant `/one` (review.reviewResult).
function readVerdict(applicant: any): { answer: string | null; status: string | null; rejectType: string | null; labels: string[] } {
  const review = applicant?.review ?? applicant?.reviewResult ? applicant : applicant?.review ? applicant : applicant;
  const r = applicant?.review ?? {};
  const rr = r?.reviewResult ?? applicant?.reviewResult ?? {};
  return {
    answer: rr?.reviewAnswer ?? null,
    status: r?.reviewStatus ?? applicant?.reviewStatus ?? null,
    rejectType: rr?.reviewRejectType ?? null,
    labels: Array.isArray(rr?.rejectLabels) ? rr.rejectLabels : [],
  };
}

function proposedAction(dbStatus: string, verdict: { answer: string | null; status: string | null; rejectType: string | null }): string {
  if (!verdict.answer) {
    return verdict.status && verdict.status !== 'completed'
      ? `RIEN — revue encore « ${verdict.status} » côté fournisseur`
      : 'RIEN — pas de verdict récupérable';
  }
  if (verdict.answer === 'GREEN') {
    return dbStatus === 'APPROVED' ? 'RIEN — déjà APPROVED' : '➜ PASSER Kyc APPROVED (désync à rattraper)';
  }
  if (verdict.answer === 'RED') {
    return verdict.rejectType === 'FINAL'
      ? '➜ confirmer REJECTED (refus définitif)'
      : 'RIEN — refus RETRY : le client doit refaire (déjà géré par le flux)';
  }
  return `RIEN — verdict inattendu « ${verdict.answer} »`;
}

async function main() {
  const prisma = new PrismaClient();
  const sumsub = new SumsubService({} as any, {} as any, {} as any);
  const apiAvailable = hasSumsubKeys();
  try {
    console.log('================ DRY-RUN rattrapage KYC Sumsub (LECTURE SEULE) ================');
    console.log(`API Sumsub interrogeable ici : ${apiAvailable ? 'OUI' : 'NON (clés SUMSUB_* absentes — relancer sur staging)'}`);

    const candidates = await prisma.user.findMany({
      where: {
        sumsubApplicantId: { not: null },
        kyc: { is: { status: 'PENDING' } },
      },
      select: {
        id: true, email: true, sumsubApplicantId: true, sumsubReviewStatus: true,
        kyc: { select: { status: true, sumsubReviewRejectType: true, sumsubRejectLabels: true, updatedAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    console.log(`\nCandidats (Kyc PENDING + sumsubApplicantId) : ${candidates.length}\n`);

    let wouldApprove = 0;
    for (const u of candidates) {
      let verdict = { answer: null as string | null, status: null as string | null, rejectType: null as string | null, labels: [] as string[] };
      let apiNote = '';
      if (apiAvailable) {
        try {
          const applicant = await sumsub.getApplicant(u.sumsubApplicantId as string);
          verdict = readVerdict(applicant);
        } catch (e: any) {
          apiNote = `API erreur: ${e?.message ?? e}`;
        }
      } else {
        apiNote = 'API non interrogée (clés absentes ici)';
      }
      const action = apiAvailable && !apiNote ? proposedAction(u.kyc!.status, verdict) : `(indéterminé — ${apiNote})`;
      if (action.startsWith('➜ PASSER')) wouldApprove++;
      console.log(`• ${u.id}  <${u.email}>`);
      console.log(`    base: Kyc=${u.kyc!.status}  rejectType=${u.kyc!.sumsubReviewRejectType ?? '—'} labels=[${u.kyc!.sumsubRejectLabels.join(',')}]  user.reviewStatus=${u.sumsubReviewStatus ?? '—'}`);
      console.log(`    API : answer=${verdict.answer ?? '—'} status=${verdict.status ?? '—'} rejectType=${verdict.rejectType ?? '—'}${apiNote ? '  (' + apiNote + ')' : ''}`);
      console.log(`    action proposée: ${action}`);
    }

    console.log(`\n──────── RÉSUMÉ (DRY-RUN, rien appliqué) ────────`);
    console.log(`Total candidats PENDING+applicantId : ${candidates.length}`);
    if (apiAvailable) console.log(`À passer APPROVED (GREEN réel ≠ base) : ${wouldApprove}`);
    else console.log(`Résultats API indisponibles ici → relancer sur staging pour le verdict réel.`);
    console.log('AUCUNE écriture effectuée.');
  } finally {
    await prisma.$disconnect();
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
