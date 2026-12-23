"use client";
/** Page bodies of the alumni area (/alumni/…) and the student "Alumni & careers" page. */
import { useState } from "react";
import { Briefcase, CalendarDays, GraduationCap, HeartHandshake, Pencil, Plus, Trash2, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { AlumniDirectory, AlumniProfileForm, MentorList, PostFeed, PostForm, RequestList, str } from "./AlumniParts";

/** /alumni — events and news from the institution. */
export function AlumniHome() {
  const { t } = useI18n();
  const [kind, setKind] = useState<"EVENT" | "NEWS">("EVENT");
  return (
    <div className="page-container">
      <PageHeader icon={<CalendarDays />} title={t("alumni.navHome")} description={t("alumni.subHome")} />
      <Tabs className="mb-5" label={t("alumni.navHome")} value={kind} onChange={setKind} items={[{ value: "EVENT", label: t("alumni.post.EVENT") }, { value: "NEWS", label: t("alumni.post.NEWS") }]} />
      <PostFeed key={kind} query={{ kind }} canDiscuss empty={<EmptyState title={t("alumni.post.none")} />} />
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
        <JobBoard canDiscuss />
      ) : (
        <PostFeed
          query={{ mine: "true" }}
          canDiscuss
          empty={<EmptyState title={t("alumni.post.none")} description={t("alumni.post.shareJobHint")} />}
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

function JobBoard({ canDiscuss }: { canDiscuss: boolean }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<"JOB" | "INTERNSHIP">("JOB");
  return (
    <div className="space-y-4">
      <Tabs label={t("alumni.post.kind")} value={kind} onChange={setKind} items={[{ value: "JOB", label: t("alumni.post.JOB") }, { value: "INTERNSHIP", label: t("alumni.post.INTERNSHIP") }]} />
      <PostFeed key={kind} query={{ kind }} canDiscuss={canDiscuss} empty={<EmptyState icon={<Briefcase className="h-7 w-7" aria-hidden />} title={t("alumni.post.noneJobs")} />} />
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
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
          <span>{t("alumni.mentor.notOffering")}</span>
          <Button asChild size="sm" variant="outline">
            <Link href="/alumni/profile">{t("alumni.navProfile")}</Link>
          </Button>
        </div>
      )}
      <RequestList />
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
      {tab === "myRequests" && <RequestList />}
    </div>
  );
}
