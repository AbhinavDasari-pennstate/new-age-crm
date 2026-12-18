import { notFound } from "next/navigation";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { TelInput } from "../../../../components/ui/input";
import { MarginRow } from "../../../../components/ui/margin";
import { content, parseVariant } from "../../content";
import { PortalFrame } from "../portal-frame";

export default async function PortalStart({ params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const v = parseVariant(variant);
  if (!v) notFound();
  const c = content(v.lang);
  const s = c.start;

  return (
    <PortalFrame theme={v.theme} c={c} page="start">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{s.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{s.lede}</p>
      </MarginRow>
      <ol>
        {s.steps.map((step, i) => (
          <li key={step}>
            <MarginRow
              margin={i === 0 ? <b className="block font-semibold text-mar-ink">{`${s.step} 1`}</b> : `${s.step} ${i + 1}`}
              marginClassName="pt-[9px]"
            >
              <p className={i === 0 ? "border-t border-rule py-2 text-lead font-semibold" : "border-t border-rule py-2 text-lead text-mut"}>{step}</p>
            </MarginRow>
          </li>
        ))}
      </ol>
      <MarginRow columnClassName="pt-3.5">
        <form method="post">
          <TelInput label={s.mobileLabel} placeholder={s.mobilePlaceholder} hint={s.mobileHint} name="mobile" required />
          <Button variant="primary" wide className="mt-3.5" type="submit">
            {s.send}
          </Button>
        </form>
        <p className="mt-3.5 flex gap-2 text-small text-mut">
          <Icon name="lock" />
          <span>{s.lock}</span>
        </p>
      </MarginRow>
    </PortalFrame>
  );
}
