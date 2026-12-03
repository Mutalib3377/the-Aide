const ERRORS: Record<string, string> = {
  denied: "Google sign-in was cancelled.",
  state: "That sign-in link expired. Please try again.",
  google: "We couldn’t finish signing you in with Google. Please try again.",
  signin_first: "Please sign in first, then connect your accounts.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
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
          <p className="s">Sign in to manage your inbox, calendar and promises in one place.</p>
        </div>
        {message && (
          <p role="alert" className="s" style={{ background: "#FEF2F2", color: "#991B1B", padding: "10px 12px", borderRadius: 8 }}>
            {message}
          </p>
        )}
        <a className="btn-p" href="/api/auth/google?intent=login" style={{ minHeight: 42 }}>
          Continue with Google
        </a>
        <p className="xs">Your data is encrypted and never used to train AI models.</p>
      </div>
    </main>
  );
}
