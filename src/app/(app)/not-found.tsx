import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <h1 className="text-xl font-bold text-brand-700">Page not found</h1>
      <Link href="/" className="mt-4 inline-block text-sm text-brand-600 underline">Back to the start</Link>
    </div>
  );
}
