import { Logo } from "@/components/logo";
import { isDemo } from "@/lib/env";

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
    <main className="min-h-screen flex items-center justify-center p-5">
      <div className="card w-full" style={{ maxWidth: 380, padding: "36px 32px 28px", gap: 22, alignItems: "center", textAlign: "center" }}>
        <Logo size={56} />
        <div className="flex flex-col gap-2">
          <h1 style={{ fontSize: 26 }}>Lunga Agent</h1>
          <p className="s">Your inbox sorted, promises kept and replies drafted. Nothing is sent until you approve it.</p>
        </div>
        {deleted && <p role="status" className="notice notice-good" style={{ textAlign: "left" }}><span className="notice-text">Your account and data were deleted, and Google access was revoked.</span></p>}
        {message && <p role="alert" className="notice notice-bad" style={{ textAlign: "left" }}><span className="notice-text">{message}</span></p>}
        {isDemo() ? (
          <form action="/api/auth/demo" method="post" className="w-full flex flex-col gap-2">
            <button className="btn-p w-full" type="submit" style={{ minHeight: 44 }}>See the demo</button>
            <span className="xs">You’ll be signed in as Amaka Obi, a made-up executive in Lagos. Everything is sample data, and nothing you do sends a real email.</span>
          </form>
        ) : (
          <a className="btn-p w-full" href="/api/auth/google?intent=login" style={{ minHeight: 44 }}>Continue with Google</a>
        )}
        <p className="xs">
          Never used to train AI models. <a href="/terms" className="underline">Terms</a> · <a href="/privacy" className="underline">Privacy</a>
        </p>
      </div>
    </main>
  );
}
