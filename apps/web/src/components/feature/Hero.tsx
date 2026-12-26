"use client";

import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { greetingKey } from "@/lib/greeting";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { DocumentTitle } from "@/components/ui/document-title";
import { SchoolSky, sceneForRole, type SkyPhase, type SkyScene } from "@/components/art/SchoolSky";

/**
 * Buttons handed in by a page keep their own markup; on the sky they become glass buttons,
 * and the first one (the main job of the role) a solid white one. `!` because the Button
 * variants carry their own hover and dark colours.
 */
const ACTIONS = [
  "flex flex-wrap gap-2 sm:gap-2.5 max-sm:[&>:is(a,button)]:!h-10 max-sm:[&>:is(a,button)]:!px-3.5",
  "[&>:is(a,button)]:!border [&>:is(a,button)]:!border-white/40 [&>:is(a,button)]:!bg-[hsl(192_62%_9%/0.4)] [&>:is(a,button)]:!text-white",
  "[&>:is(a,button)]:!shadow-none [&>:is(a,button)]:backdrop-blur-md [&>:is(a,button):hover]:!bg-[hsl(192_62%_9%/0.58)] [&>:is(a,button)]:!brightness-100",
  "[&>:is(a,button):first-child]:!border-white [&>:is(a,button):first-child]:!bg-white [&>:is(a,button):first-child]:!text-[hsl(170_45%_13%)]",
  "[&>:is(a,button):first-child:hover]:!bg-white/90 [&>:is(a,button):first-child]:!shadow-lift",
  "[&>:is(a,button)]:focus-visible:!ring-white [&>:is(a,button)]:focus-visible:!ring-offset-0",
].join(" ");

/**
 * Home-screen header: the school under today's sky, the greeting, the date and the main jobs.
 * `context` is a short line about where the person is (school, class or child).
 */
export function Hero({
  subtitle,
  actions,
  children,
  context,
  phase,
  scene,
}: {
  /** The role's own picture beside the school; by default the one of the signed-in role. */
  scene?: SkyScene;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  context?: ReactNode;
  /** Fix the sky (tests, previews); otherwise it follows the clock. */
  phase?: SkyPhase;
}) {
  const { user } = useAuth();
  const { t } = useI18n();
  const f = useFormat();
  const h = new Date().getHours();
  // The name is often in Latin letters inside an Urdu greeting: its own span keeps its direction and lets it weigh the same as the Nastaliq beside it.
  const NAME = "\u0001";
  const key = greetingKey(h);
  return (
    <section
      data-testid="hero"
      className="relative isolate -mx-4 -mt-6 mb-6 overflow-hidden rounded-b-3xl text-white shadow-soft dark:shadow-none dark:ring-1 dark:ring-inset dark:ring-white/[.08] sm:mx-0 sm:mt-0 sm:rounded-3xl"
    >
      <DocumentTitle title={t("nav.dashboard")} />
      <SchoolSky phase={phase} scene={scene ?? sceneForRole(user?.role)} />
      {/* Scrim on the start side, and a little from the top on phones, so white text passes AA on every sky. */}
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-r from-[hsl(192_62%_9%/0.58)] via-[hsl(192_62%_9%/0.36)] via-35% to-transparent to-60% rtl:bg-gradient-to-l"
      />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-[hsl(192_62%_9%/0.44)] via-[hsl(192_62%_9%/0.28)] via-60% to-transparent sm:hidden" />
      {/* Phones: greeting and buttons in about 200px, so the first job below is on the first screen. */}
      <div className="relative flex flex-col gap-3 px-5 pb-[68px] pt-4 sm:min-h-[228px] sm:justify-center sm:gap-4 sm:px-8 sm:py-7">
        <div className="relative w-fit max-w-[34rem] [text-shadow:0_1px_2px_hsl(192_62%_9%/0.45)] before:absolute before:-inset-x-8 before:-inset-y-5 before:-z-10 before:rounded-[48px] before:bg-[hsl(192_62%_9%/0.56)] before:blur-2xl">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-medium text-white max-sm:pe-12 sm:text-sm">
            <span>{f.longDay(new Date())}</span>
            {context && (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/[.16] px-2.5 py-0.5 backdrop-blur-md [text-shadow:none]">{context}</span>
            )}
          </p>
          <h1 className="mt-1 font-display text-[24px] font-semibold leading-tight tracking-tight sm:mt-1.5 sm:text-[34px]">
            {t(key, { name: NAME })
              .split(NAME)
              .flatMap((part, i) => (i === 0 ? [part] : [<bdi key={i} className="rtl:font-medium rtl:tracking-normal">{user?.firstName ?? ""}</bdi>, part]))}
          </h1>
          {/* On phones the line is only read out: the jobs below say the same with more use. */}
          {subtitle && <p className="mt-1.5 max-w-sm text-[15px] text-white max-sm:sr-only">{subtitle}</p>}
        </div>
        {actions && <div className={ACTIONS}>{actions}</div>}
        {children && <div className="rounded-2xl border border-white/20 bg-white/[.14] p-3 backdrop-blur-md sm:p-4">{children}</div>}
      </div>
    </section>
  );
}
