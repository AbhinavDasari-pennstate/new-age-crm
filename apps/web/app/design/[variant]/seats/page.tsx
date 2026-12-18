import { notFound } from "next/navigation";
import { Button } from "../../../../components/ui/button";
import { DataTable } from "../../../../components/ui/data-table";
import { MarginRow, PageHeader } from "../../../../components/ui/margin";
import { content, parseVariant, seatMatrix } from "../../content";
import { StaffFrame } from "../staff-frame";

export default async function StaffSeatMatrix({ params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const v = parseVariant(variant);
  if (!v) notFound();
  const c = content(v.lang);
  const matrix = seatMatrix(v.lang);

  return (
    <StaffFrame base={`/design/${variant}`} theme={v.theme} c={c} current="seatMatrix" title={c.seats.title} wide>
      <div className="md:pt-3">
        <PageHeader
          title={c.seats.title}
          sub={c.seats.sub}
          hideTitleOnPhone
          actions={
            <>
              <Button>{c.actions.compare}</Button>
              <Button>{c.actions.export}</Button>
            </>
          }
        />
        <DataTable caption={c.seats.caption} labelHeading={c.seats.programme} marginHeading={c.seats.changed} groups={matrix.groups} rows={matrix.rows} />
        <MarginRow>
          <p className="mt-3 text-small text-mut">{c.seats.key}</p>
        </MarginRow>
      </div>
    </StaffFrame>
  );
}
