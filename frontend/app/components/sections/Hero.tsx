import Link from 'next/link';
import Image from 'next/image';

// Hero — refonte page d'accueil (feat/homepage-redesign), modèle grey.co.
// Deux colonnes desktop, empilées mobile. Fond blanc, beaucoup d'air.
// Police : font-satoshi. Couleurs : jetons site-* uniquement, aucun dégradé.
export default function Hero() {
  return (
    <section className="bg-site-paper font-satoshi">
      <div className="mx-auto grid max-w-[1280px] grid-cols-1 items-center gap-12 px-6 py-16 md:py-24 lg:grid-cols-2 lg:gap-16 lg:py-28">

        {/* ── COLONNE GAUCHE ── */}
        <div>
          <span className="inline-block rounded-full bg-site-accent/10 px-4 py-2 text-[13px] font-medium text-site-accent">
            Verification free · Card 1,500 HTG · 0% transfer fees
          </span>

          <h1 className="mt-6 font-satoshi text-[36px] font-bold leading-[1.05] tracking-tight text-site-ink md:text-[48px] lg:text-[56px]">
            Pay anywhere online. From Haiti.
          </h1>

          <p className="mt-5 max-w-[32rem] text-[18px] leading-relaxed text-site-muted">
            Create a virtual dollar card from your phone and pay on Amazon,
            Netflix, AliExpress and anywhere Visa is accepted. Send and receive
            money with zero fees.
          </p>

          <div className="mt-8">
            <Link
              href="/register"
              className="inline-flex items-center justify-center rounded-full bg-site-accent px-7 py-4 text-[16px] font-medium text-white transition-colors hover:bg-site-accentDark"
            >
              {"Get started — it's free"}
            </Link>
          </div>

          <p className="mt-4 text-[14px] text-site-muted">
            Join 11,000+ users in Haiti, the Dominican Republic and the US
          </p>
        </div>

        {/* ── COLONNE DROITE ── */}
        <div className="w-full">
          {/* 2026-12-01 — Image TEMPORAIRE : /carte_for_the_app.png sert de
              placeholder. À remplacer par une photo (ratio du conteneur ~1096x710). */}
          <div className="flex aspect-[1096/710] items-center justify-center overflow-hidden rounded-[32px] bg-site-line p-8 md:p-12">
            <Image
              src="/carte_for_the_app.png"
              alt="Carte virtuelle en dollars OZAMAPAY"
              width={1012}
              height={638}
              priority
              className="h-auto w-full max-w-[520px] rounded-2xl shadow-[0_24px_60px_-20px_rgba(27,31,40,0.30)]"
            />
          </div>
        </div>

      </div>
    </section>
  );
}
