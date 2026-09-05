import * as Fathom from "fathom-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FATHOM_EVENTS_ID, FATHOM_DROPDOWN_EVENTS_ID, FATHOM_NO_EVENTS_ID, CHAINS_MONITOR } from "./useAnalytics";
import { connectWallet } from "./useConnect";

const toHex = (num) => {
  return "0x" + num.toString(16);
};

export async function addToNetwork({ address, chain, rpc }) {
  try {
    if (window.ethereum) {
      if (!address) {
        await connectWallet();
      }

      const rpcUrls = rpc ? [rpc] : chain.rpc.map((r) => r?.url ?? r);

      const params = {
        chainId: toHex(chain.chainId), // A 0x-prefixed hexadecimal string
        chainName: chain.name,
        nativeCurrency: {
          name: chain.nativeCurrency.name,
          symbol: chain.nativeCurrency.symbol, // 2-6 characters long
          decimals: chain.nativeCurrency.decimals,
        },
        rpcUrls,
        blockExplorerUrls: [
          chain.explorers && chain.explorers.length > 0 && chain.explorers[0].url
            ? chain.explorers[0].url
            : chain.infoURL,
        ],
      };

      const result = await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [params, address],
      });

      // the 'wallet_addEthereumChain' method returns null if the request was successful
      if (result === null && CHAINS_MONITOR.includes(chain.chainId)) {
        Fathom.trackGoal(FATHOM_NO_EVENTS_ID[chain.chainId], 0);
      }

      return result;
    } else {
      throw new Error("No Ethereum Wallet");
    }
  } catch (error) {
    // console.error rather than console.log: this is an error path, and browser
    // devtools/error reporters filter and group by level.
    console.error(error);
    return false;
  }
}

export default function useAddToNetwork() {
  // useQueryClient() reads the client that pages/_app.js put on the context.
  // `new QueryClient()` built a second, empty client on every render instead, so
  // the invalidation below ran against a cache holding no queries at all and did
  // nothing -- after adding a chain, the connected-account state was never
  // re-read.
  const queryClient = useQueryClient();

  return useMutation(addToNetwork, {
    onSettled: () => {
      // Scoped to the "accounts" key (hooks/useAccount.jsx) -- the only query
      // whose result this mutation can change, because addToNetwork may trigger
      // a wallet connect. An unfiltered invalidateQueries() would additionally
      // restart every per-RPC latency probe rendered by useRPCData, which is
      // dozens to hundreds of requests that already refresh on their own 60s
      // interval. The object form is used because the positional-queryKey
      // overload is deprecated in @tanstack/react-query v4.
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
    },
  });
}
