import { notFound } from "next/navigation";
import { Button } from "../../../../components/ui/button";
import { Figures } from "../../../../components/ui/figures";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { MarginItem, MarginList } from "../../../../components/ui/margin-list";
import { content, parseVariant } from "../../content";
import { StaffFrame } from "../staff-frame";

export default async function StaffMyDay({ params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const v = parseVariant(variant);
  if (!v) notFound();
  const c = content(v.lang);
  const d = c.myDay;

  return (
    <StaffFrame base={`/design/${variant}`} theme={v.theme} c={c} current="myDay" title={d.title}>
      <div className="pt-0 md:pt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_316px]">
        <div>
          <PageHeader title={d.title} hideTitleOnPhone />
          <MarginRow className="md:hidden">
            <p className="mt-0.5 mb-1 font-serif text-lead text-mut">{d.lede}</p>
          </MarginRow>
          <MarginList defaultOpen="aarav">
            {d.groups.map((group, gi) => (
              <div key={group.label}>
                <MarginHeading count={group.count} aside={group.aside}>
                  {group.label}
                </MarginHeading>
                {d.queue
                  .filter((q) => q.group === gi)
                  .map((q) => {
                    const call = (
                      <Button key="call" variant={q.whatsappFirst ? "secondary" : "primary"} icon="phone">
                        {c.actions.callNow}
                      </Button>
                    );
                    const whatsapp = (
                      <Button key="whatsapp" variant={q.whatsappFirst ? "primary" : "secondary"} icon="chat">
                        {c.actions.whatsapp}
                      </Button>
                    );
                    return (
                      <MarginItem
                        key={q.id}
                        value={q.id}
                        margin={
                          <MarginNote strong={q.time} short={q.timeShort}>
                            {q.late}
                          </MarginNote>
                        }
                        name={q.name}
                        line={q.line}
                        context={q.context}
                        detail={q.detail}
                        actions={
                          <>
                            {q.whatsappFirst ? [whatsapp, call] : [call, whatsapp]}
                            <Button>{c.actions.logOutcome}</Button>
                            <Button>{c.actions.snooze}</Button>
                          </>
                        }
                      />
                    );
                  })}
                {group.aside ? (
                  <MarginRow className="md:hidden">
                    <p className="border-t border-line py-3 text-mut">{group.aside}</p>
                  </MarginRow>
                ) : null}
              </div>
            ))}
          </MarginList>
        </div>

        <aside aria-label={d.briefTitle} className="hidden pr-7 pl-1.5 lg:block">
          <h2 className="pt-1.5 pb-3 font-serif text-[19px] leading-[1.3] font-semibold text-pri">{d.briefTitle}</h2>
          <Figures items={d.brief} />
          <h2 className="mt-[22px] pt-1.5 pb-3 font-serif text-[19px] leading-[1.3] font-semibold text-pri">{d.askTitle}</h2>
          <ul>
            {d.asks.map((ask) => (
              <li key={ask} className="border-t border-line">
                <a href="#ask" className="flex min-h-11 items-center py-1 font-semibold text-pri hover:underline">
                  {ask}
                </a>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </StaffFrame>
  );
}
