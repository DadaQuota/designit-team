import Link from "next/link";
import LiveGarmentTryOn from "../../src/components/LiveGarmentTryOn";
export default function TryOnPage() {
  return <main className="mx-auto max-w-6xl px-4 py-6"><Link href="/studio" className="mb-5 inline-block underline">← Back to Studio</Link><LiveGarmentTryOn /></main>;
}
