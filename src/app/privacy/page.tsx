import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";

export const metadata: Metadata = { title: "Privacy policy · Campus OS" };

// Public on purpose: Google's OAuth verification requires a privacy policy
// anyone can read, linked from the homepage. Keep this in sync with what the
// code actually stores and sends; the Gmail section in particular mirrors
// syncEmailAction (src/app/email/actions.ts).

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

export default function PrivacyPage() {
  const contactEmail = process.env.CONTACT_EMAIL?.trim();

  return (
    <div className="min-h-screen bg-bg px-4 pb-12 pt-[calc(1.25rem+env(safe-area-inset-top))] text-ink">
      <nav className="mx-auto mb-8 flex max-w-3xl items-center">
        <Link href="/" aria-label="Campus OS home">
          <Logo />
        </Link>
      </nav>
      <article className="card mx-auto flex max-w-3xl flex-col gap-8 p-6 text-sm leading-relaxed text-ink-soft sm:p-10">
        <header>
          <p className="eyebrow">Legal</p>
          <h1 className="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Privacy policy</h1>
          <p className="mt-1 text-xs text-ink-faint">Last updated December 30, 2026</p>
          <p className="mt-4">
            Campus OS is a personal academic organizer. It pulls your classes and assignments from your school&apos;s
            learning system (Canvas, Schoology, D2L Brightspace or Blackboard), reads
            school-related email from Gmail if you connect it, and turns lecture recordings into notes. This page
            covers what it stores, which outside services see your data, and how to delete it.
          </p>
        </header>

        <Section title="What Campus OS stores">
          <ul className="flex list-disc flex-col gap-2 pl-5">
            <li>
              <strong className="text-ink">Your account:</strong> your email address, your password as a bcrypt hash
              (never the password itself), your time zone, your name if you add one,
              when you allowed AI features, whether you let AI sort your email, and which announcements you&apos;ve
              closed.
            </li>
            <li>
              <strong className="text-ink">Canvas, if you connect it:</strong> your Canvas address and access token
              (encrypted), your courses, assignments, due dates and submission status, and the text of course files,
              pages and syllabi it imports. If you turn on Grades, also your current grade in each course when Canvas
              shows it to you, and each time it changes. Files you upload yourself keep only their text; the file is
              deleted once the text is read.
            </li>
            <li>
              <strong className="text-ink">Schoology, if you connect it:</strong> your Schoology address and API key
              and secret (encrypted), your Schoology user ID and time zone, your courses, assignments, due dates,
              whether you&apos;ve turned work in, which work is graded, and the text of course files and pages it
              imports.
            </li>
            <li>
              <strong className="text-ink">Brightspace or Blackboard, through the Campus OS extension for Chrome:</strong>{" "}
              the address of your school&apos;s site, and, for the courses you choose in the extension, their names,
              assignments with their directions, due dates and whether you&apos;ve turned them in or been graded, and
              the text of the course files and pages your account can open there. The extension reads these in your
              own browser with the sign-in you already have; it never sees your school password and never reads or
              stores your cookies, and Campus OS never receives either. Files you can&apos;t open, and anything in a
              course you didn&apos;t choose, aren&apos;t read. The extension keeps only a token that connects it to your
              Campus OS account (stored as a one-way hash on our side) and which courses you chose.
            </li>
            <li>
              <strong className="text-ink">Canvas, Brightspace or Blackboard, by calendar link:</strong> your calendar link
              (encrypted, since it works like a password for your calendar), and the classes, assignments with any
              directions, due dates and exams on that calendar, with any class names you change.
            </li>
            <li>
              <strong className="text-ink">Gmail, if you connect it:</strong> read-only access tokens (encrypted). Each
              sync reads the inbox messages from the last 60 days that it hasn&apos;t seen yet. For school-related
              messages it keeps the sender, subject, date, a short summary and the message text. For everything else it
              keeps only the sender, subject and date, so it can skip that message next time. With AI features on,
              Anthropic does this sorting, so it receives all of these messages, not only the school-related ones (see
              Outside services).
            </li>
            <li>
              <strong className="text-ink">Lectures:</strong> audio you record in the app or upload, stored in Vercel
              Blob at a hard-to-guess link, plus its transcript and the notes generated from it. Campus OS uses your
              microphone only while you&apos;re recording, and only after you allow it.
            </li>
            <li>
              <strong className="text-ink">What you add yourself:</strong> notes, schedule, resources, exams,
              availability, and the flashcards you make on a class&apos;s Study tab (with which ones you&apos;ve marked
              learned and when each is due for review). Also, depending on the features you turn on: which features
              those are, grades you type in and your grade goals, professors&apos; email addresses and office hours,
              your work and other weekly commitments and the latest you want to study, and exam prep sessions with
              whether you did them.
            </li>
            <li>
              <strong className="text-ink">Connected apps, if you connect one (ChatGPT or Claude):</strong> which app, when you
              connected it and last used it, and its access tokens as one-way hashes (never the tokens themselves).
            </li>
            <li>
              <strong className="text-ink">If you asked your school to turn on Campus OS</strong> before November 2026
              (the old &ldquo;Ask your school&rdquo; email): which school, when, and the address you sent it to. Campus OS
              no longer asks for this, and what was saved is deleted with your account.
            </li>
            <li>
              <strong className="text-ink">Your calendar link, if you make one:</strong> the private link your calendar
              app uses for your class meeting times, as a one-way hash plus an encrypted copy so Schedule can show it to
              you again.
            </li>
            <li>
              <strong className="text-ink">Sign-in and sign-up attempts:</strong> the internet (IP) address and, for a
              wrong password or a reset request, the email address typed, to stop people guessing passwords or
              flooding an inbox. They stop counting within a day and are cleared in regular cleanups after that.
            </li>
            <li>
              <strong className="text-ink">Use of limited features:</strong> the times you used features that have a limit,
              such as asking the AI helper a question or adding a lecture, but not what you asked. They stop counting after a
              day, or 30 days for questions, and are cleared in regular cleanups after that.
            </li>
            <li>
              <strong className="text-ink">Your age range, in the iPhone and iPad app:</strong> where the law requires
              it, the app asks Apple for your age range (such as 16 to 17), never your birthdate. It&apos;s used
              only to follow age laws: if it&apos;s under 13, the account is paused. Campus OS doesn&apos;t keep the
              range, only when it asked and whether the account is paused.
            </li>
            <li>
              <strong className="text-ink">Your plan, if you subscribe:</strong> which plan, its status and renewal
              date, and the ID Stripe or Apple uses for the subscription. Campus OS never sees or stores your card
              number.
            </li>
            <li>
              <strong className="text-ink">On your own device:</strong> a cookie that keeps you signed in, short-lived
              ones while you connect Gmail, and small cookies or settings that remember choices such as &ldquo;Not
              now&rdquo;. None are used for ads or to follow you on other sites. The iPhone, iPad and Mac app also
              keeps upcoming reminders, and each recording until it&apos;s uploaded or you delete it.
            </li>
          </ul>
        </Section>

        <Section title="Outside services">
          <ul className="flex list-disc flex-col gap-2 pl-5">
            <li>
              <strong className="text-ink">Vercel</strong> hosts the app and stores lecture audio.
            </li>
            <li>
              <strong className="text-ink">Prisma Postgres</strong> hosts the database and keeps snapshots of it for 7
              days.
            </li>
            <li>
              <strong className="text-ink">GitHub</strong> stores backup copies of the database, encrypted before they get
              there. GitHub doesn&apos;t have the key that opens them.
            </li>
            <li>
              <strong className="text-ink">Anthropic (Claude)</strong> writes AI answers, lecture notes, flashcards and
              assignment breakdowns, sorts email, reads scanned PDFs, and finds office hours in a syllabus when you ask. It receives only what each feature
              needs, such as a class&apos;s notes and assignments or a lecture transcript. If you connect Gmail with AI
              features on, it receives the sender, subject and text of each inbox message a sync reads, including
              personal ones, to tell which are about school.
              Anthropic{" "}
              <a
                href="https://privacy.anthropic.com/en/articles/7996868-i-want-to-opt-out-of-my-prompts-and-results-being-used-for-training-models"
                className="underline hover:text-ink"
              >
                doesn&apos;t train its models on API data
              </a>{" "}
              by default.
            </li>
            <li>
              <strong className="text-ink">AssemblyAI</strong> transcribes lecture audio. Campus OS deletes each
              transcript from AssemblyAI as soon as it&apos;s saved in Campus OS.
            </li>
            <li>
              Anthropic and AssemblyAI get nothing until you allow AI features, which Campus OS asks before you
              first use one. You can turn them off any time under Account → AI features; with them off, email is
              sorted without AI and nothing is sent to either service.
            </li>
            <li>
              <strong className="text-ink">Resend</strong> sends password reset emails. It gets your email address and
              the reset link, only when you ask for one.
            </li>
            <li>
              <strong className="text-ink">Stripe</strong> processes payments on the website, and{" "}
              <strong className="text-ink">Apple</strong> processes payments in the iPhone, iPad and Mac app. Your payment
              details go straight to them.
            </li>
            <li>
              <strong className="text-ink">ChatGPT (OpenAI)</strong>, only if you connect Campus OS to ChatGPT and
              tap Allow. ChatGPT can then read, when a request in your chat needs it: your name and email address,
              your classes (meeting times, professor, room and current grade), assignments with their directions,
              due dates, status and steps, exams, your notes and lecture notes, and the text of your course files. It
              can&apos;t change anything in Campus OS and never gets your password, your school connections or your
              Gmail. What it reads becomes part of your ChatGPT conversation, under{" "}
              <a href="https://openai.com/policies/privacy-policy" className="underline hover:text-ink">
                OpenAI&apos;s privacy policy
              </a>
              . Disconnect any time under Account → ChatGPT and Claude; changing your password disconnects it too.
            </li>
            <li>
              <strong className="text-ink">Claude (Anthropic)</strong>, only if you add Campus OS to your own Claude
              account (on claude.ai, or in the Claude desktop or mobile app) and tap Allow. Claude can then read the same
              things as ChatGPT above, when a request in your chat needs it, and likewise can&apos;t change anything in
              Campus OS or get your password, your school connections or your Gmail. What it reads becomes part of your
              Claude conversation, under your Claude account&apos;s settings and{" "}
              <a href="https://www.anthropic.com/legal/privacy" className="underline hover:text-ink">
                Anthropic&apos;s privacy policy
              </a>
              , not Campus OS&apos;s own use of Anthropic described above. Disconnect any time under Account → ChatGPT
              and Claude; changing your password disconnects it too.
            </li>
            <li>
              <strong className="text-ink">Your calendar app</strong> (Apple, Google, Outlook or another), only if you
              add your classes to it from Schedule. It reads your class names, course codes, meeting times and rooms
              from your private link every few hours, under that calendar&apos;s own privacy policy. Anyone you give the
              link to can see the same. Schedule → Make a new link stops the old one working.
            </li>
            <li>
              <strong className="text-ink">Google (Gmail)</strong> and <strong className="text-ink">your school&apos;s
              learning system</strong> (Canvas, Schoology, Brightspace or Blackboard) are where your data comes from.
              Campus OS only reads from them. It can&apos;t send, delete or change your email, or change anything in
              your courses.
            </li>
          </ul>
          <p>Campus OS doesn&apos;t sell your data, show ads, or use your data to train AI models.</p>
        </Section>

        <Section title="Google user data">
          <p>
            Campus OS&apos;s use and transfer to any other app of information received from Google APIs will adhere
            to the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              className="underline hover:text-ink"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. Gmail data is used only to show you your school-related email
            and to suggest schedule changes that you approve.
          </p>
        </Section>

        <Section title="Deleting your data">
          <ul className="flex list-disc flex-col gap-2 pl-5">
            <li>
              <strong className="text-ink">Everything:</strong> Account → Delete account. This removes your account
              and all of its data (backups expire a little later; see below), deletes your lecture audio and any transcripts still at AssemblyAI, and revokes
              Campus OS&apos;s Gmail access at Google. It also cancels a subscription bought on the website. One bought
              in the app is billed by Apple, so cancel it in your device&apos;s Settings → your name → Subscriptions.
            </li>
            <li>
              <strong className="text-ink">Backups:</strong> copies of the database made before you delete something can
              still contain it. They&apos;re used only to recover from a failure, and expire on their own: within 7 days
              at Prisma and within 90 days at GitHub.
            </li>
            <li>
              <strong className="text-ink">Gmail only:</strong> Email → Disconnect deletes the stored tokens and the emails
              saved in Campus OS, and revokes access at Google. You can also remove Campus OS at{" "}
              <a href="https://myaccount.google.com/permissions" className="underline hover:text-ink">
                myaccount.google.com/permissions
              </a>
              .
            </li>
            <li>
              <strong className="text-ink">Canvas only:</strong> Connect → Canvas → Disconnect deletes the stored token.
              Classes, assignments and files already brought in stay in Campus OS; deleting your account removes them.
              Delete the token in Canvas as well, under Account → Settings → Approved Integrations.
            </li>
            <li>
              <strong className="text-ink">Canvas by calendar link:</strong> Connect → Canvas → Disconnect deletes the
              stored link. Classes and assignments already brought in stay in Campus OS; deleting your account removes them.
            </li>
            <li>
              <strong className="text-ink">ChatGPT or Claude only:</strong> Account → ChatGPT and Claude → Disconnect stops
              that app from reading your account. What it already read stays in those conversations; delete them in
              ChatGPT or Claude.
            </li>
            <li>
              <strong className="text-ink">Schoology, Brightspace or Blackboard only:</strong> Connect → that system →
              Disconnect deletes the stored key or calendar link. To stop the key or link working entirely, reset your
              API key on Schoology&apos;s /api page, or turn off or reset calendar sharing in Brightspace or Blackboard.
              Classes and assignments already brought in stay in Campus OS until you delete them or your account.
            </li>
            <li>
              <strong className="text-ink">The Campus OS extension:</strong> Connect → Brightspace or Blackboard →
              Disconnect stops syncing and, once no school site uses it, cuts the extension off from your account. In
              the extension, &ldquo;Stop syncing this site&rdquo; removes its access to your school&apos;s site, and removing
              the extension from Chrome deletes everything it kept. What already came in stays in Campus OS until you
              delete it or your account.
            </li>
          </ul>
        </Section>

        <Section title="Security">
          <p>
            Passwords are hashed with bcrypt. Canvas tokens, Schoology keys, calendar links and Gmail tokens are
            encrypted with AES-256-GCM. Sessions are
            stored as keyed hashes, so a copy of the database alone can&apos;t sign anyone in. All traffic uses HTTPS.
          </p>
        </Section>

        {contactEmail && (
          <Section title="Contact">
            <p>
              Questions or requests about your data: <span className="text-ink">{contactEmail}</span>
            </p>
          </Section>
        )}

        <Section title="Changes">
          <p>If this policy changes, the date at the top changes with it.</p>
        </Section>
      </article>
    </div>
  );
}
