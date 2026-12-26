"use client";
/** Page bodies of the alumni area (/alumni/…) and the student "Alumni & careers" page. */
import { useState } from "react";
import { Briefcase, CalendarDays, GraduationCap, HeartHandshake, Newspaper, Pencil, Plus, Trash2, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { ActionTile, TileGrid } from "@/components/ui/action-tile";
import { PageHeader } from "@/components/ui/page-header";
import { Hero } from "@/components/feature/Hero";
import { NeedsYou } from "@/components/feature/dashboard/NeedsYou";
import { EmptyState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { AlumniDirectory, AlumniProfileForm, MentorList, PostFeed, PostForm, RequestList, str } from "./AlumniParts";

/** /alumni — the alumni home: who waits for you, the network in four tiles, then events and news. */
export function AlumniHome() {
  const { t } = useI18n();
  const [kind, setKind] = useState<"EVENT" | "NEWS">("EVENT");
  // Students whose request the school approved and who wait for this mentor's answer.
  const waiting = useApi<Rec[]>(E.alumni.requests, { status: "PENDING_MENTOR", limit: 100 });
  const n = (waiting.data ?? []).length;
  return (
    <div className="page-container">
      <Hero subtitle={t("alumni.home.sub")} />
      <div className="space-y-6">
        {n > 0 && (
          <NeedsYou
            items={[{ key: "mentor", area: "coral", icon: <HeartHandshake />, title: t("alumni.home.requestsWaiting", { n }), href: "/alumni/mentorship", action: t("alumni.home.answer") }]}
          />
        )}
        <section aria-label={t("alumni.home.tiles")}>
          <h2 className="font-display mb-3 text-lg font-semibold">{t("alumni.home.tiles")}</h2>
          <TileGrid className="grid-cols-2 sm:grid-cols-4 xl:grid-cols-4">
            <ActionTile area="slate" icon={<Users />} label={t("alumni.navDirectory")} href="/alumni/directory" />
            <ActionTile area="clay" icon={<Briefcase />} label={t("alumni.navJobs")} href="/alumni/jobs" />
            <ActionTile area="coral" icon={<HeartHandshake />} label={t("alumni.navMentorship")} href="/alumni/mentorship" count={n} />
            <ActionTile area="indigo" icon={<UserRound />} label={t("alumni.navProfile")} href="/alumni/profile" />
          </TileGrid>
        </section>
        <section aria-label={t("alumni.home.happening")}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold">{t("alumni.home.happening")}</h2>
            <Tabs label={t("alumni.navHome")} value={kind} onChange={setKind} items={[{ value: "EVENT", label: t("alumni.post.EVENT"), icon: <CalendarDays /> }, { value: "NEWS", label: t("alumni.post.NEWS"), icon: <Newspaper /> }]} />
          </div>
          <PostFeed
            key={kind}
            query={{ kind }}
            canDiscuss
            empty={kind === "EVENT" ? <EmptyState illustration="calendar" area="indigo" title={t("alumni.home.noEvents")} description={t("alumni.home.noEventsHint")} /> : <EmptyState illustration="bell" area="rose" title={t("alumni.home.noNews")} />}
          />
        </section>
      </div>
    </div>
  );
}

export function AlumniDirectoryPage() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<Users />} title={t("alumni.navDirectory")} description={t("alumni.subDirectory")} />
      <AlumniDirectory />
    </div>
  );
}

/** /alumni/jobs — the approved board, plus the alumnus' own posts (any status). */
export function AlumniJobsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [tab, setTab] = useState<"jobs" | "myPosts">("jobs");
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const remove = async (post: Rec) => {
    if (!(await confirm({ title: t("alumni.post.deleteConfirm"), body: str(post.title), danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(E.alumni.post(str(post.id)));
      toast.success(t("common.deletedOk"));
      invalidate(E.alumni.posts);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="page-container">
      <PageHeader
        icon={<Briefcase />}
        title={t("alumni.navJobs")}
        description={t("alumni.subJobs")}
        actions={
          <Button onClick={() => setEdit(null)}>
            <Plus /> {t("alumni.post.shareJob")}
          </Button>
        }
      />
      <Tabs className="mb-5" label={t("alumni.navJobs")} value={tab} onChange={setTab} items={[{ value: "jobs", label: t("alumni.tabs.jobs") }, { value: "myPosts", label: t("alumni.tabs.myPosts") }]} />
      {tab === "jobs" ? (
        <JobBoard canDiscuss onShare={() => setEdit(null)} />
      ) : (
        <PostFeed
          query={{ mine: "true" }}
          canDiscuss
          empty={
            <EmptyState
              illustration="plane"
              area="clay"
              title={t("alumni.home.noMyPosts")}
              description={t("alumni.post.shareJobHint")}
              action={
                <Button onClick={() => setEdit(null)}>
                  <Plus /> {t("alumni.post.shareJob")}
                </Button>
              }
            />
          }
          actionsFor={(p) => (
            <>
              <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(p)}>
                <Pencil />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(p)}>
                <Trash2 />
              </Button>
            </>
          )}
        />
      )}
      {edit !== undefined && <PostForm post={edit} kinds={["JOB", "INTERNSHIP"]} onClose={() => setEdit(undefined)} />}
      {dialog}
    </div>
  );
}

function JobBoard({ canDiscuss, onShare }: { canDiscuss: boolean; onShare?: () => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<"JOB" | "INTERNSHIP">("JOB");
  return (
    <div className="space-y-4">
      <ChipGroup single label={t("alumni.post.kind")} value={[kind]} onChange={(v) => setKind(v[0] ?? kind)} options={[{ value: "JOB", label: t("alumni.post.JOB") }, { value: "INTERNSHIP", label: t("alumni.post.INTERNSHIP") }]} />
      <PostFeed key={kind} query={{ kind }} canDiscuss={canDiscuss} empty={
          <EmptyState
            area="clay"
            icon={<Briefcase className="h-7 w-7" aria-hidden />}
            title={t("alumni.post.noneJobs")}
            description={onShare ? t("alumni.home.noJobsHint") : undefined}
            action={
              onShare ? (
                <Button onClick={onShare}>
                  <Plus /> {t("alumni.post.shareJob")}
                </Button>
              ) : undefined
            }
          />
        }
      />
    </div>
  );
}

/** /alumni/mentorship — requests the school approved for this mentor. */
export function AlumniMentorshipPage() {
  const { t } = useI18n();
  const me = useApi<Rec>(E.alumni.me);
  return (
    <div className="page-container">
      <PageHeader icon={<HeartHandshake />} title={t("alumni.navMentorship")} description={t("alumni.subMentorship")} />
      {me.data && !me.data.mentorshipOptIn && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-area-coral/30 bg-area-coral/[.06] p-4 text-[15px]">
          <span className="min-w-0 flex-1 basis-56">{t("alumni.mentor.notOffering")}</span>
          <Button asChild>
            <Link href="/alumni/profile">{t("alumni.navProfile")}</Link>
          </Button>
        </div>
      )}
      <RequestList
        emptyAction={
          <Button asChild variant="outline">
            <Link href="/alumni/directory">
              <Users /> {t("alumni.mentor.seeDirectory")}
            </Link>
          </Button>
        }
      />
    </div>
  );
}

export function AlumniProfilePage() {
  const { t } = useI18n();
  return (
    <div className="page-container">
      <PageHeader icon={<UserRound />} title={t("alumni.navProfile")} description={t("alumni.subProfile")} />
      <AlumniProfileForm />
    </div>
  );
}

/** /student/alumni — mentors, the job board (read-only) and the student's own requests. */
export function StudentAlumniPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"mentors" | "jobs" | "myRequests">("mentors");
  return (
    <div className="page-container">
      <PageHeader icon={<GraduationCap />} title={t("alumni.navStudent")} description={t("alumni.subStudent")} />
      <Tabs
        className="mb-5"
        label={t("alumni.navStudent")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "mentors", label: t("alumni.tabs.mentors") },
          { value: "jobs", label: t("alumni.tabs.jobs") },
          { value: "myRequests", label: t("alumni.tabs.myRequests") },
        ]}
      />
      {tab === "mentors" && <MentorList />}
      {tab === "jobs" && <JobBoard canDiscuss={false} />}
      {tab === "myRequests" && (
        <RequestList
          emptyAction={
            <Button onClick={() => setTab("mentors")}>
              <HeartHandshake /> {t("alumni.mentor.findMentor")}
            </Button>
          }
        />
      )}
    </div>
  );
}
