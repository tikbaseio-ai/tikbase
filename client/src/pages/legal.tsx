import { Link } from 'wouter';
import { LegalPage } from '@/components/SiteShell';

const UPDATED = 'December 1, 2026';

export function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated={UPDATED}>
      <p>
        These terms cover your use of TikBase, a research tool for TikTok Shop affiliates. By creating an account or
        using the site you agree to them. If you do not agree, please do not use TikBase.
      </p>

      <section>
        <h2>What TikBase is</h2>
        <p>
          TikBase ranks TikTok Shop products, creators and videos. Rankings are rebuilt on a nightly refresh when
          collection credits allow, so they are not live. Some revenue figures are modeled from public signals such as
          views and sales counters rather than measured from a shop&apos;s own records, and the app marks which is which.
          Treat every figure as a research aid, not a guarantee of sales.
        </p>
      </section>

      <section>
        <h2>Accounts</h2>
        <ul>
          <li>You are responsible for keeping your login secure and for activity under your account.</li>
          <li>Give us a real email address. One person per account.</li>
          <li>You can delete your account at any time from Settings.</li>
        </ul>
      </section>

      <section>
        <h2>Plans and billing</h2>
        <p>
          The Free plan shows a limited slice of the rankings. Pro is $44.99 per month, or billed yearly at a lower
          monthly rate shown on the <Link href="/dashboard/plans">Plans</Link> page. Payments are processed by Stripe,
          or by Apple for subscriptions bought in the iOS app. Subscriptions renew until cancelled. You can cancel from
          the Billing page.
        </p>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <ul>
          <li>Do not scrape, resell or redistribute TikBase data in bulk, or use automated means to bypass plan limits.</li>
          <li>Do not attempt to access other users&apos; accounts or interfere with the service.</li>
          <li>CSV exports are for your own research and campaign planning.</li>
        </ul>
      </section>

      <section>
        <h2>Third-party platforms</h2>
        <p>
          TikBase is independent. It is not affiliated with, endorsed by or sponsored by TikTok or TikTok Shop. Product,
          creator and video names belong to their owners.
        </p>
      </section>

      <section>
        <h2>No warranty and limits of liability</h2>
        <p>
          The service is provided as is. Data can be incomplete, delayed or wrong, and we do not promise that any product
          will sell. To the extent the law allows, TikBase is not liable for lost profit or business decisions made from
          what you see here.
        </p>
      </section>

      <section>
        <h2>Changes</h2>
        <p>
          We may update these terms. The date at the top shows the latest version. Continuing to use TikBase after a
          change means you accept it.
        </p>
      </section>

      <section>
        <h2>Questions</h2>
        <p>See the <Link href="/contact">Contact</Link> page.</p>
      </section>
    </LegalPage>
  );
}

export function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated={UPDATED}>
      <p>
        This page explains what TikBase collects and why, in plain language. We keep it short because we collect little.
      </p>

      <section>
        <h2>What we collect</h2>
        <ul>
          <li>
            <strong>Account details.</strong> Your email address, and a password hash if you sign up with a password. If
            you use Google sign-in, we receive the email and name Google shares with us.
          </li>
          <li>
            <strong>Subscription status.</strong> Whether you are on Free or Pro, and the identifiers needed to match your
            account to its Stripe or Apple subscription.
          </li>
          <li>
            <strong>Referral code.</strong> If you arrived through an affiliate link, the code is kept in your browser for
            up to 30 days and attached to your account when you sign up.
          </li>
          <li>
            <strong>Saved items.</strong> Products and videos you save are stored in your browser, per account.
          </li>
        </ul>
      </section>

      <section>
        <h2>What we do not collect</h2>
        <p>
          We never see your card number. Payment details go straight to Stripe or Apple. We do not sell personal
          information.
        </p>
      </section>

      <section>
        <h2>The data in the rankings</h2>
        <p>
          Rankings are built from publicly available TikTok Shop listings and videos. They describe products, shops and
          public creator accounts, not TikBase users.
        </p>
      </section>

      <section>
        <h2>Who processes data for us</h2>
        <ul>
          <li>Supabase, for authentication and our database.</li>
          <li>Stripe and Apple, for payments.</li>
          <li>Vercel, for hosting.</li>
        </ul>
      </section>

      <section>
        <h2>Your choices</h2>
        <p>
          You can delete your account and its stored data from <Link href="/dashboard/settings">Settings</Link> at any
          time. You can clear saved items by clearing your browser storage.
        </p>
      </section>

      <section>
        <h2>Questions</h2>
        <p>See the <Link href="/contact">Contact</Link> page.</p>
      </section>
    </LegalPage>
  );
}

export function ContactPage() {
  return (
    <LegalPage title="Contact">
      <div className="rounded-2xl border border-border bg-card p-6 shadow-soft" data-testid="contact-soon">
        <p className="eyebrow mb-2">Coming soon</p>
        <p className="text-lg font-semibold tracking-tight text-foreground">
          We have not opened a public support address yet.
        </p>
        <p className="mt-2 text-muted-foreground">
          Rather than show a form that goes nowhere, this page will list the way to reach us as soon as it exists.
        </p>
      </div>

      <section>
        <h2>In the meantime</h2>
        <ul>
          <li>
            Subscription or invoice questions: use <Link href="/dashboard/billing">Billing</Link>, which opens the
            payment portal where you can update a card, download invoices or cancel.
          </li>
          <li>
            Forgot your password: use <Link href="/forgot-password">Forgot password</Link>.
          </li>
          <li>
            Delete your account and data: <Link href="/dashboard/settings">Settings</Link>.
          </li>
        </ul>
      </section>
    </LegalPage>
  );
}
