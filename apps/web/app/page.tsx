"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import Shell from "../components/Shell.tsx";
import { AlertIcon, CalendarIcon, CheckIcon, ChevronRightIcon, PlusIcon, PostIcon, UsersIcon, WalletIcon } from "../components/icons.tsx";
import { LeadStatusBadge, sourceLabel, timeAgo } from "../components/lead-ui.tsx";
import { ErrorNote } from "../components/listing-ui.tsx";
import { VisitStatusBadge, dayLabel, visitGroup } from "../components/visit-ui.tsx";
import { postStage, type PostState } from "../components/post-ui.tsx";
import { useAuth } from "../lib/auth-context.tsx";
import { apiFetch } from "../lib/api.ts";

interface Post extends PostState {
  id: string;
  updatedAt: string;
}

interface Lead {
  id: string;
  name: string | null;
  phone: string;
  status: string;
  source: string;
  projectName: string | null;
  visitAt: string | null;
  nextFollowUp: unknown;
  lastContactedAt: string | null;
  updatedAt: string;
}

interface Visit {
  id: string;
  leadId: string;
  name: string | null;
  phone: string;
  projectName: string;
  scheduledAt: string;
  status: string;
}

interface HomeData {
  listings: Array<{ id: string }>;
  posts: Post[];
  leads: Lead[];
  visits: Visit[];
  minutesLeft: number;
  week: { leads: { total: number; booked: number }; calls: { finished: number; answered: number } };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LOW_MINUTES = 30;
const QUIET_DAYS = 3;

async function fetchHome(orgId: string): Promise<HomeData> {
  const base = `/api/orgs/${orgId}`;
  const [listings, posts, leads, visits, billing, week] = await Promise.all([
    apiFetch<Pick<HomeData, "listings">>(`${base}/listings`),
    apiFetch<Pick<HomeData, "posts">>(`${base}/posts`),
    apiFetch<Pick<HomeData, "leads">>(`${base}/leads`),
    apiFetch<Pick<HomeData, "visits">>(`${base}/visits`),
    apiFetch<{ minutes: { total: number } }>(`${base}/billing`),
    apiFetch<HomeData["week"]>(`${base}/analytics?period=7d`)
  ]);
  return { ...listings, ...posts, ...leads, ...visits, minutesLeft: billing.minutes.total, week };
}

interface Task {
  key: string;
  icon: typeof AlertIcon;
  urgent?: boolean;
  title: string;
  detail: string;
  href: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What needs the broker, most pressing first. */
function getTasks({ posts, leads, visits, minutesLeft }: HomeData): Task[] {
  const now = Date.now();
  const tasks: Task[] = [];
  if (minutesLeft < LOW_MINUTES) {
    tasks.push({
      key: "minutes",
      icon: WalletIcon,
      urgent: minutesLeft < 1,
      title: minutesLeft < 1 ? "AI calls are paused" : `Only ${plural(minutesLeft, "calling minute")} left`,
      detail: minutesLeft < 1 ? "You have no calling minutes left. New buyers won't be called until you add some." : "AI calls stop when you reach zero.",
      href: "/wallet"
    });
  }

  const endOfTomorrow = new Date().setHours(48, 0, 0, 0);
  const unconfirmed = visits.filter((v) => v.status === "SCHEDULED" && visitGroup(v) === "upcoming" && new Date(v.scheduledAt).getTime() < endOfTomorrow);
  if (unconfirmed.length > 0) {
    tasks.push({
      key: "confirm",
      icon: CalendarIcon,
      title: `Confirm ${plural(unconfirmed.length, "visit")} for today or tomorrow`,
      detail: "Check that the buyer is still coming.",
      href: "/visits"
    });
  }

  const overdue = visits.filter((v) => visitGroup(v) === "update").length;
  if (overdue > 0) {
    tasks.push({ key: "update", icon: CheckIcon, title: `Did they come? ${plural(overdue, "visit")} to update`, detail: "Mark each buyer as visited or didn't come.", href: "/visits?show=update" });
  }

  const quiet = leads.filter(
    (l) => l.status === "WARM_FOLLOW_UP" && !l.visitAt && !l.nextFollowUp && now - new Date(l.lastContactedAt ?? l.updatedAt).getTime() > QUIET_DAYS * DAY_MS
  ).length;
  if (quiet > 0) {
    tasks.push({
      key: "quiet",
      icon: UsersIcon,
      title: `Follow up with ${plural(quiet, "interested buyer")}`,
      detail: `Nobody has contacted them for more than ${QUIET_DAYS} days.`,
      href: "/leads?show=interested"
    });
  }

  // Older ones were probably shared by hand, so they'd only nag.
  const recent = posts.filter((p) => now - new Date(p.updatedAt).getTime() < 7 * DAY_MS);
  const failed = recent.filter((p) => ["failed", "publishFailed"].includes(postStage(p)));
  const ready = recent.filter((p) => postStage(p) === "ready");
  const postsHref = (list: Post[]) => (list.length === 1 ? `/posts/${list[0]!.id}` : "/posts");
  if (failed.length > 0) {
    tasks.push({ key: "failed", icon: AlertIcon, urgent: true, title: `${plural(failed.length, "post")} didn't go through`, detail: "See what went wrong and try again.", href: postsHref(failed) });
  }
  if (ready.length > 0) {
    tasks.push({ key: "ready", icon: PostIcon, title: `${plural(ready.length, "post is", "posts are")} ready to publish`, detail: "Check them, then share them with buyers.", href: postsHref(ready) });
  }
  return tasks;
}

function Section({ title, link, children }: { title: string; link?: { href: string; label: string }; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 className="section-title">{title}</h2>
        {link && (
          <Link href={link.href} className="text-sm link py-1">
            {link.label}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function TaskList({ tasks }: { tasks: Task[] }) {
  if (tasks.length === 0) {
    return (
      <div className="card p-4 flex items-center gap-3 text-sm text-slate-700">
        <span className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
          <CheckIcon width={18} height={18} />
        </span>
        You're all caught up. Nothing needs you right now.
      </div>
    );
  }
  return (
    <ul className="card divide-y divide-slate-100 overflow-hidden">
      {tasks.map(({ key, icon: Icon, urgent, title, detail, href }) => (
        <li key={key}>
          <Link href={href} className="flex items-center gap-3 p-4 hover:bg-slate-50 transition-colors">
            <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${urgent ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
              <Icon width={18} height={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-slate-900">{title}</span>
              <span className="block text-sm text-slate-600">{detail}</span>
            </span>
            <ChevronRightIcon width={18} height={18} className="text-slate-400 shrink-0" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function GettingStarted({ data }: { data: HomeData }) {
  const steps = [
    { title: "Add a property", detail: "It gets its own page to share with buyers.", href: "/listings/new", done: data.listings.length > 0 },
    { title: "Make a post", detail: "Turn its photos into a post and a video.", href: "/posts", done: data.posts.length > 0 },
    { title: "Get your first lead", detail: "Publish the post, share the property page, or add a buyer yourself.", href: "/leads", done: data.leads.length > 0 },
    { title: "Book a site visit", detail: "The AI agent calls new leads and books visits for you.", href: "/visits", done: data.visits.length > 0 }
  ];
  const next = steps.findIndex((s) => !s.done);
  return (
    <Section title={`Get started: ${steps.filter((s) => s.done).length} of ${steps.length} done`}>
      <ol className="card divide-y divide-slate-100 overflow-hidden">
        {steps.map((step, i) => (
          <li key={step.title}>
            <Link href={step.href} className={`flex items-center gap-3 p-4 transition-colors ${i === next ? "bg-brand-50/60 hover:bg-brand-50" : "hover:bg-slate-50"}`}>
              <span
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm font-medium ${
                  step.done ? "bg-emerald-50 text-emerald-700" : i === next ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"
                }`}
              >
                {step.done ? <CheckIcon width={16} height={16} /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block font-medium ${step.done ? "text-slate-500" : "text-slate-900"}`}>
                  {step.title}
                  {step.done && <span className="sr-only"> (done)</span>}
                </span>
                {!step.done && <span className="block text-sm text-slate-600">{step.detail}</span>}
              </span>
              {!step.done && <ChevronRightIcon width={18} height={18} className="text-slate-400 shrink-0" />}
            </Link>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function PersonRow({ href, name, detail, badge }: { href: string; name: string; detail: string; badge: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
        <span className="min-w-0">
          <span className="block font-medium text-slate-900 truncate">{name}</span>
          <span className="block text-sm text-slate-600">{detail}</span>
        </span>
        {badge}
      </Link>
    </li>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="card p-6 text-center text-sm text-slate-600">{children}</p>;

function Stat({ href, label, value, detail }: { href: string; label: string; value: string; detail: string }) {
  return (
    <Link href={href} className="card-interactive p-4 block">
      <span className="block text-sm text-slate-600">{label}</span>
      <span className="block text-2xl font-semibold text-slate-900 mt-1">{value}</span>
      <span className="block text-xs text-slate-500 mt-1">{detail}</span>
    </Link>
  );
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function HomeBody() {
  const { selectedOrgId, orgs, roleForSelectedOrg } = useAuth();
  const [loaded, setLoaded] = useState<{ orgId: string; data: HomeData } | null>(null);
  const [failed, setFailed] = useState(false);
  const canEdit = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";

  useEffect(() => {
    if (!selectedOrgId) return;
    const orgId = selectedOrgId;
    let current = true;
    async function load() {
      try {
        const data = await fetchHome(orgId);
        if (!current) return;
        setLoaded({ orgId, data });
        setFailed(false);
      } catch {
        if (current) setFailed(true);
      }
    }
    void load();
    const interval = setInterval(load, 30_000);
    return () => {
      current = false;
      clearInterval(interval);
    };
  }, [selectedOrgId]);

  if (!loaded || loaded.orgId !== selectedOrgId) {
    return failed ? <ErrorNote>Couldn't load your home page. Trying again…</ErrorNote> : <HomeSkeleton />;
  }

  const { data } = loaded;
  const { week } = data;
  const tasks = getTasks(data);
  // Both lists arrive sorted: visits soonest first, leads latest first.
  const upcoming = data.visits.filter((v) => visitGroup(v) === "upcoming");
  // Once a visit has been booked they know their way around.
  const isNew = data.visits.length === 0;

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title break-words">{greeting()}</h1>
          <p className="page-subtitle">Here's what needs you today at {orgs.find((o) => o.id === selectedOrgId)?.name ?? "your agency"}.</p>
        </div>
        {canEdit && (
          <Link href="/listings/new" className="btn-primary min-h-[40px]">
            <PlusIcon width={16} height={16} />
            Add property
          </Link>
        )}
      </div>

      {failed && <ErrorNote>Couldn't refresh this page, so it may be out of date. Trying again…</ErrorNote>}

      {isNew && <GettingStarted data={data} />}
      {(!isNew || tasks.length > 0) && (
        <Section title="To do">
          <TaskList tasks={tasks} />
        </Section>
      )}

      {data.leads.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Section title="Next visits" link={{ href: "/visits", label: upcoming.length > 5 ? `See all ${upcoming.length}` : "See all" }}>
            {upcoming.length === 0 ? (
              <Empty>No upcoming visits.</Empty>
            ) : (
              <ul className="card divide-y divide-slate-100 overflow-hidden">
                {upcoming.slice(0, 5).map((v) => (
                  <PersonRow
                    key={v.id}
                    href={`/leads/${v.leadId}`}
                    name={v.name ?? v.phone}
                    detail={`${dayLabel(v.scheduledAt)}, ${new Date(v.scheduledAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })} · ${v.projectName}`}
                    badge={<VisitStatusBadge status={v.status} />}
                  />
                ))}
              </ul>
            )}
          </Section>
          <Section title="Latest leads" link={{ href: "/leads", label: data.leads.length > 5 ? `See all ${data.leads.length}` : "See all" }}>
            <ul className="card divide-y divide-slate-100 overflow-hidden">
              {data.leads.slice(0, 5).map((l) => (
                <PersonRow
                  key={l.id}
                  href={`/leads/${l.id}`}
                  name={l.name ?? l.phone}
                  detail={`${l.projectName ?? sourceLabel(l.source)} · ${timeAgo(l.updatedAt)}`}
                  badge={<LeadStatusBadge status={l.status} />}
                />
              ))}
            </ul>
          </Section>
        </div>
      )}

      {data.leads.length > 0 && (
        <Section title="Last 7 days" link={{ href: "/analytics?show=7d", label: "See analytics" }}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat href="/leads" label="New leads" value={week.leads.total.toLocaleString("en-IN")} detail="Buyers who got in touch" />
            <Stat href="/visits" label="Booked a visit" value={week.leads.booked.toLocaleString("en-IN")} detail="Of these new leads" />
            <Stat href="/analytics?show=7d" label="AI calls answered" value={week.calls.answered.toLocaleString("en-IN")} detail={`Of ${plural(week.calls.finished, "call")}`} />
            <Stat href="/wallet" label="Calling minutes" value={data.minutesLeft.toLocaleString("en-IN")} detail="Left right now" />
          </div>
        </Section>
      )}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="animate-fade-in space-y-6">
      <div className="skeleton h-12 max-w-xs" />
      <div className="skeleton h-40" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="skeleton h-72" />
        <div className="skeleton h-72" />
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <Shell>
      <HomeBody />
    </Shell>
  );
}
