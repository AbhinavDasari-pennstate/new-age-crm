import { Button } from "../../components/ui/button";
import { MarginPage, MarginRow } from "../../components/ui/margin";
import { appCopy } from "../../lib/app-copy";

export default function Offline() {
  return (
    <MarginPage as="main" className="min-h-dvh py-8">
      {(["en", "hi"] as const).map((lang, i) => {
        const Heading = i === 0 ? "h1" : "h2";
        return (
          <MarginRow key={lang} className="pb-6">
            <div lang={lang}>
              <Heading className="font-serif text-title-sm font-semibold">{appCopy.offline[i]}</Heading>
              <p className="my-3 text-lead">{appCopy.privacy[i]}</p>
              <Button asChild variant="secondary">
                <a href="" style={{ display: "inline-flex", alignItems: "center", minHeight: 44, minWidth: 44 }}>{appCopy.retry[i]}</a>
              </Button>
            </div>
          </MarginRow>
        );
      })}
    </MarginPage>
  );
}
