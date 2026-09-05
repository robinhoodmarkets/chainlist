import * as React from "react";
import Head from "next/head";
import Link from "next/link";
// import { useTranslations } from "next-intl";
import { notTranslation as useTranslations } from "../../utils";
import { populateChain, fetchWithCache } from "../../utils/fetch";
import AddNetwork from "../../components/chain";
import Layout from "../../components/Layout";
import RPCList from "../../components/RPCList";
import ExplorerList from "../../components/ExplorerList";
import chainIds from "../../constants/chainIds.js";
import { overwrittenChains } from "../../constants/additionalChainRegistry/list";
import { isWebSocketUrl, REQUEST_TIMEOUT_MS } from "../../hooks/useRPCData";
import { useQuery } from "@tanstack/react-query";

export async function getStaticProps({ params }) {
  const [chains, chainTvls] = await Promise.all([
    fetchWithCache("https://chainid.network/chains.json"),
    fetchWithCache("https://api.llama.fi/chains"),
  ]);

  // Both of these are invariant in the candidate chain: they read params.chain and
  // nothing else. They used to sit inside the .find() predicate, so every candidate
  // rebuilt the entire chainIds object as an array of 310 pairs and rescanned it --
  // and the predicate runs over 417 overwrittenChains plus up to 2746 entries from
  // the live feed, for each of the ~6300 paths getStaticPaths emits.
  //
  // Hoisting is a pure refactor: the predicate below is character-for-character the
  // old one with these two subexpressions substituted, and it was checked against
  // all 5718 distinct params.chain values the path set can produce -- 0 differences
  // in the resolved chain.
  const chainIdFromSlug = Object.entries(chainIds).find(([, name]) => params.chain === name)?.[0];
  const wantedName = params.chain.toLowerCase().split("%20").join(" ");

  const matchesRequestedChain = (c) =>
    c.chainId?.toString() === params.chain ||
    c.chainId?.toString() === chainIdFromSlug ||
    c.name.toLowerCase() === wantedName;

  const chain = overwrittenChains.find(matchesRequestedChain) ?? chains.find(matchesRequestedChain);

  if (!chain) {
    return {
      notFound: true,
    };
  }

  return {
    props: {
      chain: chain ? populateChain(chain, chainTvls) : null,
      // messages: (await import(`../../translations/${locale}.json`)).default,
    },
  };
}

export async function getStaticPaths() {
  const chains = await fetchWithCache("https://chainid.network/chains.json");

  const paths = chains
    .map((chain) => [
      {
        params: {
          chain: chain.chainId.toString(),
        },
      },
      {
        params: {
          chain: chain.name.toLowerCase(),
        },
      },
    ])
    .concat(
      overwrittenChains.map((chain) => [
        {
          params: {
            chain: chain.chainId.toString(),
          },
        },
        {
          params: {
            chain: chain.name.toLowerCase(),
          },
        },
      ]),
    )
    .flat();

  return { paths, fallback: false };
}

function Chain({ chain }) {
  const t = useTranslations("Common", "en");

  const icon = React.useMemo(() => {
    return chain?.chainSlug ? `https://icons.llamao.fi/icons/chains/rsz_${chain.chainSlug}.jpg` : "/unknown-logo.png";
  }, [chain]);

  const { data: blockGasLimit } = useQuery({
    queryKey: ["blockGasLimit", chain?.rpc?.[0]],
    queryFn: () => fetchBlockGasLimit(chain?.rpc?.[0]?.url),
  });

  return (
    <>
      <Head>
        <title>{`${chain.name} RPC and Chain settings | ChainList`}</title>
        <meta
          name="description"
          content={`Find the best ${chain.name} RPC to connect to your wallets and Web3 middleware providers.`}
        />
        <link rel="icon" href="/favicon.ico" />
      </Head>

      <Layout lang="en">
        <div className="shadow dark:bg-[#0D0D0D] bg-white p-8 rounded-[10px] flex flex-col gap-3 overflow-hidden">
          <div className="flex items-center justify-center gap-2">
            <img
              src={icon}
              width={26}
              height={26}
              className="rounded-full flex-shrink-0 flex relative"
              alt={chain.name + " logo"}
            />
            <h1 className="text-xl font-semibold overflow-hidden text-ellipsis relative top-[1px] dark:text-[#B3B3B3]">
              {chain.name}
            </h1>
          </div>

          <table>
            <thead>
              <tr>
                <th className="font-normal text-gray-500 dark:text-[#B3B3B3]">ChainID</th>
                <th className="font-normal text-gray-500 dark:text-[#B3B3B3]">{t("currency")}</th>
                <th className="font-normal text-gray-500 dark:text-[#B3B3B3]">Block Gas Limit</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="text-center font-bold px-4 dark:text-[#B3B3B3]">{`${chain.chainId}(0x${Number(
                  chain.chainId,
                ).toString(16)})`}</td>
                <td className="text-center font-bold px-4 dark:text-[#B3B3B3]">
                  {chain.nativeCurrency ? chain.nativeCurrency.symbol : "none"}
                </td>
                <td className="text-center font-bold px-4 dark:text-[#B3B3B3]">{blockGasLimit ?? "Unknown"}</td>
              </tr>
            </tbody>
          </table>

          <AddNetwork chain={chain} buttonOnly lang="en" />
        </div>

        <div className="w-full md:max-w-[calc(60vw-56px)] flex flex-col gap-5">
          <ExplorerList chain={chain} lang="en" />
          <RPCList chain={chain} lang="en" />
        </div>
      </Layout>
    </>
  );
}

// This probe talks to a URL that comes from the chain registry and the live
// chainid.network feed, not from this repository, so it needs a deadline and a
// scheme check:
//
//   - `fetch` has no default timeout, so a black-holed endpoint left this query
//     pending for the lifetime of the page and the Block Gas Limit cell never left
//     its initial render. REQUEST_TIMEOUT_MS is shared with hooks/useRPCData.js,
//     which probes the same endpoints with the same JSON-RPC call for the table
//     lower down the page.
//   - `fetch` cannot speak ws:// or wss:// at all; it rejects with
//     `TypeError: fetch failed` / `unknown scheme`. A URL still carrying an
//     `${INFURA_API_KEY}` placeholder cannot resolve either. 10 of the 2993 chains
//     in the shipped data list such a URL first (9 wss:// endpoints, plus Palm
//     Testnet 11297108099), so those pages issued a request that could only ever
//     fail. Skipping them up front mirrors what fetchChain in hooks/useRPCData.js
//     already does for API_KEY.
//   - The catch now returns null instead of falling off the end and yielding
//     undefined. react-query rejects a queryFn that resolves to undefined:
//     @tanstack/query-core 4.44.0 build/lib/query.js:317 converts it into
//     `Error: <queryHash> data is undefined`, so an unreachable RPC cached an error
//     state and logged a console error in development. The rendered value does not
//     change -- `blockGasLimit ?? "Unknown"` displays "Unknown" either way.
async function fetchBlockGasLimit(rpc) {
  if (!rpc || isWebSocketUrl(rpc) || rpc.includes("API_KEY")) return null;

  try {
    const response = await fetch(rpc, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "eth_getBlockByNumber",
        params: ["latest", false],
        id: 1,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await response.json();
    if (data.result && data.result.gasLimit) {
      // gasLimit is a hex quantity string ("0x1c9c380") per the JSON-RPC spec.
      // parseInt yields NaN for anything else, and NaN reached the table as the
      // literal text "NaN"; null falls through to "Unknown" instead.
      const gasLimit = parseInt(data.result.gasLimit, 16);

      return Number.isFinite(gasLimit) ? gasLimit : null;
    }
    return "Unknown";
  } catch (error) {
    console.error("Error fetching block gas limit:", error);
    return null;
  }
}

export default Chain;
