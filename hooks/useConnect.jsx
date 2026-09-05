import { useMutation, useQueryClient } from "@tanstack/react-query";

export async function connectWallet() {
  try {
    if (window.ethereum) {
      const accounts = await window.ethereum.request({
        method: "eth_requestAccounts",
      });

      return {
        address: accounts && accounts.length > 0 ? accounts[0] : null,
      };
    } else {
      throw new Error("No Ethereum Wallet");
    }
  } catch (error) {
    // console.error rather than console.log: this is an error path, and browser
    // devtools/error reporters filter and group by level. A user declining the
    // wallet prompt lands here too, which is why it stays non-fatal.
    console.error(error);
    return { address: null };
  }
}

export default function useConnect() {
  // useQueryClient() reads the client that pages/_app.js put on the context.
  // `new QueryClient()` built a second, empty client on every render instead, so
  // the invalidation below ran against a cache holding no queries and did
  // nothing. The stale ["accounts"] entry that the header renders from was only
  // ever refreshed by react-query's refetchOnWindowFocus default firing when the
  // wallet popup closed and returned focus to the page -- which is why the
  // header updated most of the time and intermittently did not.
  const queryClient = useQueryClient();

  return useMutation(() => connectWallet(), {
    onSettled: () => {
      // Scoped to the "accounts" key (hooks/useAccount.jsx), the query this
      // mutation actually invalidates. An unfiltered invalidateQueries() would
      // also restart every per-RPC latency probe rendered by useRPCData, which
      // is dozens to hundreds of requests that already refresh on their own 60s
      // interval. The object form is used because the positional-queryKey
      // overload is deprecated in @tanstack/react-query v4.
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
    },
  });
}
