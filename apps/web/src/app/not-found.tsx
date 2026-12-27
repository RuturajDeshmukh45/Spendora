import Link from 'next/link';

export default function NotFound() {
  return (
    <main
      id="main-content"
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.5rem',
      }}
    >
      <div className="card" style={{ maxWidth: 420, textAlign: 'center' }}>
        <h1 style={{ margin: '0 0 0.5rem', fontSize: '1.6rem' }}>Page Not Found</h1>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-muted)' }}>
          The Spendora page you requested does not exist.
        </p>
        <Link href="/dashboard" className="btn btn-primary">
          Back to Dashboard
        </Link>
      </div>
    </main>
  );
}
