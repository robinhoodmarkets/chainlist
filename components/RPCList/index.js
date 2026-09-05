import { useEffect, useMemo, useState } from "react";
import { notTranslation as useTranslations } from "../../utils";
import CopyUrl from "../CopyUrl";
import useRPCData, { isWebSocketUrl } from "../../hooks/useRPCData";
import useAddToNetwork from "../../hooks/useAddToNetwork";
import { useRpcStore } from "../../stores";
import { renderProviderText } from "../../utils";
import { Tooltip } from "../../components/Tooltip";
import useAccount from "../../hooks/useAccount";

export default function RPCList({ chain, lang }) {
  const [sortChains, setSorting] = useState(true);

  // A Map filled in one pass, not `reduce((all, c) => ({ ...all, [c.url]: c }), {})`.
  //
  // That spread rebuilt the whole accumulator once per RPC, so building the
  // lookup was O(n^2) in both time and allocations -- and it ran on every single
  // render of this component, which re-renders on each of the per-RPC latency
  // probes as they settle. A Map also keeps URLs off Object.prototype, so an
  // endpoint whose url is "constructor" or "toString" cannot return a function
  // from this lookup; the values come from the chain registry and the live
  // chainid.network feed, neither of which this component controls.
  //
  // utils/fetch.js populateChain() normalises every entry to { url, ... } before
  // it reaches this component, so c.url is always a string here.
  const urlToData = useMemo(() => new Map(chain.rpc.map((c) => [c.url, c])), [chain.rpc]);

  const chains = useRPCData(chain.rpc);

  const data = useMemo(() => {
    // [...chains], not chains: Array.prototype.sort sorts in place, so this used
    // to reorder the array react-query itself returned, from inside a useMemo
    // during the render phase. Mutating state owned by another library while
    // rendering is exactly what React's strict mode double-render is meant to
    // catch, and it made the sort order depend on how many times this component
    // happened to render.
    const sortedData = sortChains
      ? [...chains].sort((a, b) => {
          if (a.isLoading) {
            return 1;
          }

          const h1 = a?.data?.height;
          const h2 = b?.data?.height;
          const l1 = a?.data?.latency;
          const l2 = b?.data?.latency;

          if (!h2) {
            return -1;
          }

          if (h2 - h1 > 0) {
            return 1;
          }
          if (h2 - h1 < 0) {
            return -1;
          }
          if (h1 === h2) {
            // `l1 - l2 < 0 ? -1 : 1` returned 1 for BOTH compare(a,b) and
            // compare(b,a) whenever the two latencies were equal, which is the
            // common case rather than an edge case: formatData in
            // hooks/useRPCData.js sets latency to null when a probe reports no
            // height, and `null - null` is 0, so every pair of not-yet-answered
            // rows at the same height compared as "a after b" in both
            // directions. An inconsistent comparator leaves the resulting order
            // unspecified -- V8 is free to produce any permutation and gives a
            // different one depending on array length, because its TimSort
            // switches between insertion sort and merge sort at 22 elements.
            //
            // `!latencyDelta` covers both tie shapes: 0 for equal latencies, and
            // NaN when either side is undefined (`undefined - 5`).
            const latencyDelta = l1 - l2;

            if (!latencyDelta) {
              return 0;
            }

            return latencyDelta < 0 ? -1 : 1;
          }

          // Previously the function ended here with no return, yielding undefined,
          // which sort() coerces to NaN and then treats as 0. Returning 0
          // explicitly makes "these two compare equal" the deliberate answer
          // rather than a fall-through.
          return 0;
        })
      : chains;

    const topRpc = sortedData[0]?.data ?? {};

    return sortedData.map(({ data, ...rest }) => {
      const { height = null, latency = null, url = "" } = data || {};

      let trust = "transparent";
      let disableConnect = false;

      if (!height || !latency || topRpc.height - height > 3 || latency - topRpc.latency > 5000) {
        trust = "red";
      } else if (topRpc.height - height < 2 && topRpc.latency - latency > -600) {
        trust = "green";
      } else {
        trust = "orange";
      }

      // isWebSocketUrl, shared with hooks/useRPCData.js, replaces
      // `url.includes("wss://")`. wallet_addEthereumChain accepts HTTP(S)
      // endpoints only, and the old test did not match the ws:// endpoint that
      // ships in constants/additionalChainRegistry/chainid-1919.js -- chain 1919
      // therefore offered an "Add to wallet" button that could only ever fail.
      if (isWebSocketUrl(url) || url.includes("API_KEY")) disableConnect = true;

      const lat = latency ? (latency / 1000).toFixed(3) + "s" : null;

      return {
        ...rest,
        data: { ...data, height, latency: lat, trust, disableConnect },
      };
    });
    // sortChains belongs in this list: the Pause/Resume Sorting button toggles it
    // and the callback above branches on it. It was omitted, so the button only
    // appeared to work because useQueries hands back a new array identity on
    // essentially every render, which invalidated the memo for an unrelated
    // reason.
  }, [chains, sortChains]);

  return (
    <div className="shadow dark:bg-[#0D0D0D] bg-white p-8 rounded-[10px] flex flex-col gap-3 col-span-full relative overflow-x-auto">
      <table className="m-0 border-collapse whitespace-nowrap dark:text-[#B3B3B3] text-black">
        <caption className="relative w-full px-3 py-1 text-base font-medium border border-b-0">
          <span className="mr-4">{`${chain.name} RPC URL List`}</span>
          <button
            className="text-sm font-normal flex items-center gap-1 absolute right-4 top-[2px] bottom-[2px] dark:hover:bg-[#171717] hover:bg-[#EAEAEA] px-2 rounded-[10px]"
            onClick={() => setSorting(!sortChains)}
          >
            {sortChains ? (
              <span>
                <span className="sr-only">Pause</span>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                  <path d="M5.75 3a.75.75 0 00-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 00.75-.75V3.75A.75.75 0 007.25 3h-1.5zM12.75 3a.75.75 0 00-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 00.75-.75V3.75a.75.75 0 00-.75-.75h-1.5z" />
                </svg>
              </span>
            ) : (
              <span>
                <span className="sr-only">Resume</span>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                  <path d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z" />
                </svg>
              </span>
            )}
            <span>Sorting</span>
          </button>
        </caption>
        <thead>
          <tr>
            <th className="px-3 py-1 font-medium border">RPC Server Address</th>
            <th className="px-3 py-1 font-medium border">Height</th>
            <th className="px-3 py-1 font-medium border">Latency</th>
            <th className="px-3 py-1 font-medium border">Score</th>
            <th className="px-3 py-1 font-medium border">Privacy</th>
            <th className="px-3 py-1 font-medium border"></th>
          </tr>
        </thead>

        <tbody>
          {data.map((item, index) => {
            return (
              <Row
                values={item}
                chain={chain}
                key={"rpc" + index}
                privacy={urlToData.get(item.data.url)}
                lang={lang}
                className="bg-inherit"
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const Shimmer = () => {
  return <div className="rounded h-5 w-full min-w-[40px] animate-pulse dark:bg-[#171717] bg-[#EAEAEA]"></div>;
};

function PrivacyIcon({ tracking, isOpenSource = false }) {
  switch (tracking) {
    case "yes":
      return <RedIcon />;
    case "limited":
      return <OrangeIcon />;
    case "none":
      if (isOpenSource) {
        return <LightGreenIcon />;
      }

      return <GreenIcon />;
  }

  return <EmptyIcon />;
}

const Row = ({ values, chain, privacy, lang, className }) => {
  const t = useTranslations("Common", lang);
  const { data, isLoading, refetch } = values;

  const rpcs = useRpcStore((state) => state.rpcs);
  const addRpc = useRpcStore((state) => state.addRpc);

  useEffect(() => {
    // ignore first request to a url and refetch to calculate latency which doesn't include DNS lookup
    if (data && !rpcs.includes(data.url)) {
      refetch();
      addRpc(data.url);
    }
  }, [data, rpcs, addRpc, refetch]);

  const { data: accountData } = useAccount();

  const address = accountData?.address ?? null;

  const { mutate: addToNetwork } = useAddToNetwork();

  return (
    <tr className={className}>
      <td className="border px-3 py-1 max-w-[40ch]">
        {isLoading ? <Shimmer /> : data?.url ? <CopyUrl url={data.url} /> : null}
      </td>
      <td className="px-3 py-1 text-sm text-center border">{isLoading ? <Shimmer /> : data?.height}</td>
      <td className="px-3 py-1 text-sm text-center border">{isLoading ? <Shimmer /> : data?.latency}</td>
      <td className="px-3 py-1 text-sm border">
        {isLoading ? (
          <Shimmer />
        ) : (
          <>
            {data.trust === "green" ? (
              <GreenIcon />
            ) : data.trust === "red" ? (
              <RedIcon />
            ) : data.trust === "orange" ? (
              <OrangeIcon />
            ) : null}
          </>
        )}
      </td>
      <td className="px-3 py-1 text-sm border">
        <Tooltip content={privacy?.trackingDetails || t("no-privacy-info")}>
          {isLoading ? <Shimmer /> : <PrivacyIcon tracking={privacy?.tracking} isOpenSource={privacy?.isOpenSource} />}
        </Tooltip>
      </td>
      <td className="px-3 py-1 text-sm text-center border">
        {isLoading ? (
          <Shimmer />
        ) : (
          <>
            {!data.disableConnect && (
              <button
                className="px-2 py-[2px] -my-[2px] text-center text-sm dark:hover:bg-[#171717] hover:bg-[#EAEAEA] rounded-[50px]"
                onClick={() => addToNetwork({ address, chain, rpc: data?.url })}
              >
                {t(renderProviderText(address))}
              </button>
            )}
          </>
        )}
      </td>
    </tr>
  );
};

const EmptyIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25" fill="none" className="w-4 h-4 mx-auto">
    <circle cx="12.2844" cy="12.6242" r="11.0662" stroke="black" strokeWidth="1.47549" strokeDasharray="2.95 2.95" />
  </svg>
);

const RedIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="red" className="w-5 h-5 mx-auto">
    <path
      fillRule="evenodd"
      d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z"
      clipRule="evenodd"
    />
  </svg>
);

const OrangeIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="orange" className="w-5 h-5 mx-auto">
    <path
      fillRule="evenodd"
      d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
      clipRule="evenodd"
    />
  </svg>
);

const GreenIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="green" className="w-5 h-5 mx-auto">
    <path
      fillRule="evenodd"
      d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
      clipRule="evenodd"
    />
  </svg>
);

const LightGreenIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="#43DB14" className="w-5 h-5 mx-auto">
    <path
      fillRule="evenodd"
      d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
      clipRule="evenodd"
    />
  </svg>
);
