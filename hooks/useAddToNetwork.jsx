import * as Fathom from "fathom-client";
import { useMutation } from "@tanstack/react-query";
import { FATHOM_NO_EVENTS_ID, CHAINS_MONITOR } from "./useAnalytics";
import { connectWallet } from "./useConnect";

const toHex = (num) => `0x${num.toString(16)}`;

export async function addToNetwork({ address, chain, rpc }) {
  if (typeof window === "undefined" || !window.ethereum) {
    throw new Error("No Ethereum wallet is available.");
  }

  const connectedAddress = address ?? (await connectWallet()).address;
  if (!connectedAddress) {
    throw new Error("Wallet connection did not return an address.");
  }

  const rpcUrls = (rpc ? [rpc] : chain.rpc.map((entry) => entry?.url ?? entry)).filter(
    (url) => typeof url === "string" && url.length > 0,
  );
  if (rpcUrls.length === 0) {
    throw new Error("The selected chain does not provide an RPC URL.");
  }

  const explorerUrl = chain.explorers?.[0]?.url ?? chain.infoURL;
  const params = {
    chainId: toHex(chain.chainId),
    chainName: chain.name,
    nativeCurrency: {
      name: chain.nativeCurrency.name,
      symbol: chain.nativeCurrency.symbol,
      decimals: chain.nativeCurrency.decimals,
    },
    rpcUrls,
    ...(explorerUrl ? { blockExplorerUrls: [explorerUrl] } : {}),
  };

  // EIP-3085 accepts exactly one chain parameter object.
  const result = await window.ethereum.request({
    method: "wallet_addEthereumChain",
    params: [params],
  });

  if (result === null && CHAINS_MONITOR.includes(chain.chainId)) {
    const eventId = FATHOM_NO_EVENTS_ID[chain.chainId];
    if (eventId) {
      Fathom.trackGoal(eventId, 0);
    }
  }

  return result;
}

export default function useAddToNetwork() {
  return useMutation(addToNetwork);
}
