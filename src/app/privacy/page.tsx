// Purpose: public Privacy Policy (no sign-in) — required by Google OAuth verification; matches the scopes the app requests.
import type { Metadata } from "next"
import { env } from "@/env"
import { ContactLine, LegalPage } from "@/components/legal/LegalPage"

export const metadata: Metadata = { title: "Privacy Policy · Open Drive" }

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        Open Drive is a private, personal file portal. It is run by its owner for personal use and for a small group of
        invited people. It is not a commercial product: nothing is sold, there are no ads, and your data is never sold
        or used for marketing.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details:</strong> your name, email address and profile picture from Google sign-in (scopes <code>openid</code>, <code>email</code>, <code>profile</code>), or the name and email you enter when you create an account with a password.</li>
        <li><strong>Password:</strong> if you set one, only a salted scrypt hash is stored — never the password itself.</li>
        <li><strong>Google Drive data (only if you connect a Drive):</strong> with the <code>https://www.googleapis.com/auth/drive</code> scope, Open Drive reads the list of your files and folders (names, types, sizes, dates, folder structure, image and video dimensions) to show them in the portal, and it opens, uploads, moves, renames or deletes files only when you or someone you gave access asks it to.</li>
        <li><strong>File contents:</strong> streamed from Google Drive to your browser when you open or download a file. File contents are not copied to or kept on our servers.</li>
        <li><strong>Technical records:</strong> a session cookie to keep you signed in, and short-lived logs (for example sign-in attempts, link views and API requests) used for security.</li>
      </ul>

      <h2>How we use it</h2>
      <p>
        Only to run the features you use: signing you in, showing and organising your files, sharing links you create,
        and giving the people you or an admin choose access to them. We do not use your data for advertising, profiling,
        selling, or training artificial-intelligence models. No person reads your files unless you ask for help, or it is
        needed for security or required by law.
      </p>

      <h2>Google API Services — Limited Use</h2>
      <p>
        Open Drive&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>Who can see your data</h2>
      <ul>
        <li>People inside this Open Drive installation, only as far as access is granted: the owner, and an admin of a team you belong to, can see Drives you connect; others only what is shared with them.</li>
        <li>Hosting providers that run the app for us — Vercel (web hosting) and Supabase (database) — under their own privacy terms, only to store and serve the app.</li>
        <li>Nobody else. We do not sell, rent or trade personal data.</li>
      </ul>

      <h2>Security</h2>
      <p>
        Google refresh tokens are encrypted (AES-256-GCM); passwords are hashed; all traffic uses HTTPS; access is checked
        on the server for every request.
      </p>

      <h2>Keeping and deleting data</h2>
      <ul>
        <li>Disconnecting a Drive revokes Open Drive&apos;s access at Google and deletes that Drive&apos;s file index from our database.</li>
        <li>You can also remove access any time at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">myaccount.google.com/permissions</a>.</li>
        <li>Request logs and change history are deleted automatically after 30 to 90 days. A short audit trail of sign-ups, access changes and deletions is kept for security while the account exists.</li>
        <li>To have your account and all related data deleted, ask the owner (contact below); it is done within 30 days.</li>
      </ul>

      <h2>Cookies</h2>
      <p>Only the cookies needed to keep you signed in and to finish connecting a Drive. No tracking or advertising cookies.</p>

      <h2>Children</h2>
      <p>Open Drive is not meant for children under 13, and we do not knowingly collect their data.</p>

      <h2>Changes</h2>
      <p>If this policy changes, the date above is updated. Important changes are announced to signed-in users.</p>

      <h2>Contact</h2>
      <ContactLine email={env.CONTACT_EMAIL || undefined} />
    </LegalPage>
  )
}
