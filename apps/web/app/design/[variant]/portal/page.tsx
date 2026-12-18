import { notFound } from "next/navigation";
import { Button } from "../../../../components/ui/button";
import { LetterHeading, LetterLine, MarginNote, MarginRow } from "../../../../components/ui/margin";
import { content, parseVariant } from "../../content";
import { PortalFrame } from "../portal-frame";

export default async function PortalHome({ params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const v = parseVariant(variant);
  if (!v) notFound();
  const c = content(v.lang);
  const p = c.portal;

  return (
    <PortalFrame
      theme={v.theme}
      c={c}
      page="portal"
      signedIn
      action={
        <Button variant="primary" wide>
          {p.action}
        </Button>
      }
    >
      <MarginRow margin={<MarginNote strong={p.date.strong}>{p.date.rest}</MarginNote>} marginClassName="pt-3">
        <h1 className="font-serif text-title-sm font-semibold tracking-[-0.025em]">{p.title}</h1>
        <p className="text-small text-mut">{p.sub}</p>
        <p className="mt-2 mb-1 text-lead">{p.greeting}</p>
      </MarginRow>

      <LetterHeading tone="done">{p.received.heading}</LetterHeading>
      {p.received.lines.map((line) => (
        <LetterLine key={line.date} date={line.date}>
          {line.text}
        </LetterLine>
      ))}

      <LetterHeading>{p.remains.heading}</LetterHeading>
      <div className="margin-wash">
        {p.remains.lines.map((line) => (
          <LetterLine key={line.date} date={line.date}>
            <b>{line.strong}</b>
            {line.text}
          </LetterLine>
        ))}
      </div>

      <LetterHeading>{p.after.heading}</LetterHeading>
      {p.after.lines.map((line) => (
        <LetterLine key={line.date} date={line.date}>
          {line.text}
        </LetterLine>
      ))}

      <MarginRow>
        <p className="pt-2.5 font-serif text-name font-semibold text-ok">{p.signName}</p>
        <p className="text-small text-mut">{p.signRole}</p>
      </MarginRow>
    </PortalFrame>
  );
}
