"use client";

import { useEffect, useRef, useState } from "react";

// The one file on the officer's page. A picture that does not arrive is a sentence, not a broken frame; a PDF is shown in a
// frame whose refusals are sentences of their own (the file route answers them). The link beside it opens the file alone.

export function FileView({ src, image, title, failed }: { src: string; image: boolean; title: string; failed: string }) {
  const [broken, setBroken] = useState(false);
  const picture = useRef<HTMLImageElement>(null);
  // It may have failed before the page came alive.
  useEffect(() => {
    const img = picture.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, []);
  if (broken) return <p role="status" className="py-4 text-warn">{failed}</p>;
  return image ? (
    // A plain img: a 60 second link to one person's file, which nothing may resize or cache.
    <img ref={picture} src={src} alt={title} onError={() => setBroken(true)} className="max-h-[70vh] w-full rounded-na border border-line bg-paper object-contain lg:max-h-[calc(100dvh-6rem)]" />
  ) : (
    // The viewer's own settings: no thumbnail rail, the page as wide as the frame. They stay through the redirect to the file.
    <iframe src={`${src}#navpanes=0&view=FitH`} title={title} className="h-[50vh] w-full rounded-na border border-line bg-paper md:h-[70vh] lg:h-[calc(100dvh-6rem)]" />
  );
}
