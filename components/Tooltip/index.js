import Linkify from "react-linkify";
import { Tooltip as AriaTooltip, TooltipAnchor, useTooltipStore } from "@ariakit/react/tooltip";

export const Tooltip = ({ children, content, ...props }) => {
  const tooltip = useTooltipStore({ placement: "bottom", showTimeout: 100 });

  if (!content) return <span>{children}</span>;

  return (
    <>
      <TooltipAnchor
        store={tooltip}
        className="focus-visible:ariakit-outline aria-disabled:opacity-50"
        style={{ fontWeight: "inherit" }}
        {...props}
      >
        {children}
      </TooltipAnchor>
      <AriaTooltip
        store={tooltip}
        className="max-w-md px-2 py-1 text-sm border border-gray-500 rounded bg-neutral-50 drop-shadow"
      >
        <Linkify
          componentDecorator={(decoratedHref, decoratedText, key) => (
            // target="_blank" with rel="noopener noreferrer".
            //
            // The previous value was target="blank", which is not the reserved
            // keyword: it names a window called "blank". Named targets do not get
            // the implicit noopener that "_blank" has had since 2021, so the
            // opened page received a live window.opener handle back into
            // chainlist and could navigate this tab to a look-alike wallet
            // prompt (reverse tabnabbing). Naming the window also means every
            // link in every tooltip reuses the same tab.
            //
            // These hrefs are linkified out of chain metadata that arrives from
            // contributor pull requests and from chainid.network, so they are not
            // trusted. noreferrer additionally keeps the referrer header from
            // leaking which chain page the user was on.
            <a
              key={key}
              className="text-[#2F80ED] underline"
              href={decoratedHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              {decoratedText}
            </a>
          )}
        >
          {content}
        </Linkify>
      </AriaTooltip>
    </>
  );
};
