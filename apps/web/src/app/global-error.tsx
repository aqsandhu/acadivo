"use client";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <div style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 22 }}>Something went wrong · کچھ غلط ہو گیا</h1>
          <button type="button" onClick={reset} style={{ marginTop: 16, padding: "10px 18px", borderRadius: 10, border: "1px solid #ccc", cursor: "pointer" }}>
            Try again · دوبارہ کوشش کریں
          </button>
        </div>
      </body>
    </html>
  );
}
