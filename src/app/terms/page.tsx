// Purpose: public Terms of Service (no sign-in) — required by Google OAuth verification for a personal, non-commercial app.
import type { Metadata } from "next"
import { env } from "@/env"
import { ContactLine, LegalPage } from "@/components/legal/LegalPage"

export const metadata: Metadata = { title: "Terms of Service · Open Drive" }

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        Open Drive is a personal, non-commercial file portal run by its owner for themselves and a small group of invited
        people. It is free, it is not sold, and it is not offered as a business. By signing in you agree to these terms
        and to the <a href="/privacy">Privacy Policy</a>.
      </p>

      <h2>Who may use it</h2>
      <ul>
        <li>Only people the owner or an admin approves. New accounts wait for approval, and access can be removed at any time.</li>
        <li>Keep your sign-in details private. You are responsible for what is done with your account.</li>
      </ul>

      <h2>Your files</h2>
      <ul>
        <li>Your files stay in your own Google Drive and remain yours. Open Drive does not claim any ownership of them.</li>
        <li>When you connect a Drive, you allow Open Drive to list, open, upload, move, rename, share and delete files there on your instructions, and you allow the owner and the admin of your team to do the same.</li>
        <li>You can disconnect a Drive at any time; Open Drive then loses access and removes its index of that Drive.</li>
      </ul>

      <h2>Acceptable use</h2>
      <ul>
        <li>Do not upload or share anything illegal, harmful, or that you have no right to share.</li>
        <li>Do not try to reach files, accounts or systems you were not given access to, or overload the service.</li>
        <li>Google&apos;s own <a href="https://policies.google.com/terms" target="_blank" rel="noreferrer">Terms of Service</a> also apply to your Google account and Drive.</li>
      </ul>

      <h2>No warranty</h2>
      <p>
        Open Drive is provided free and &quot;as is&quot;, without any warranty. It may be changed, paused or shut down at
        any time. Keep your own copies of important files; your originals always remain in Google Drive.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the extent the law allows, the owner is not liable for any loss of data, access, or other damage arising from
        using Open Drive.
      </p>

      <h2>Ending use</h2>
      <p>You can stop using Open Drive at any time. The owner may suspend or remove any account that breaks these terms.</p>

      <h2>Changes and law</h2>
      <p>
        These terms may be updated; the date above shows the latest version, and continuing to use Open Drive means you
        accept it. These terms are governed by the laws of India.
      </p>

      <h2>Contact</h2>
      <ContactLine email={env.CONTACT_EMAIL || undefined} />
    </LegalPage>
  )
}
