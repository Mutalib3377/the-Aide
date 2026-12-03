const ERRORS: Record<string, string> = {
  denied: "Google sign-in was cancelled.",
  state: "That sign-in link expired. Please try again.",
  google: "We couldn’t finish signing you in with Google. Please try again.",
  signin_first: "Please sign in first, then connect your accounts.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; deleted?: string }> }) {
  const { error, deleted } = await searchParams;
  const message = error ? (ERRORS[error] ?? ERRORS.google) : null;
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="card w-full max-w-sm" style={{ padding: 28, gap: 20 }}>
        <div className="flex items-center gap-3">
          <div className="logo">A</div>
          <div className="flex flex-col">
            <b>Aide</b>
            <span className="xs">Your executive PA</span>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <h1>Welcome</h1>
          <p className="s">Your executive assistant. Aide reads your Gmail and Google Calendar to sort your inbox, keep track of promises, remind you to follow up, brief you each morning and draft replies. Nothing is sent until you approve it.</p>
        </div>
        {deleted && (
          <p role="status" className="s" style={{ background: "#F0FDF4", color: "#166534", padding: "10px 12px", borderRadius: 8 }}>
            Your account and data have been deleted, and Aide&apos;s Google access was revoked.
          </p>
        )}
        {message && (
          <p role="alert" className="s" style={{ background: "#FEF2F2", color: "#991B1B", padding: "10px 12px", borderRadius: 8 }}>
            {message}
          </p>
        )}
        <a className="btn-p" href="/api/auth/google?intent=login" style={{ minHeight: 42 }}>
          Continue with Google
        </a>
        <p className="xs">
          Your data is encrypted and never used to train AI models. By continuing you agree to the <a href="/terms" className="underline">terms</a> and{" "}
          <a href="/privacy" className="underline">privacy policy</a>.
        </p>
      </div>
    </main>
  );
}
