import { useMutation } from "@tanstack/react-query";

export async function connectWallet() {
  if (typeof window === "undefined" || !window.ethereum) {
    throw new Error("No Ethereum wallet is available.");
  }

  const accounts = await window.ethereum.request({
    method: "eth_requestAccounts",
  });
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string") {
    throw new Error("The wallet did not return an account.");
  }

  return { address: accounts[0] };
}

export default function useConnect() {
  return useMutation(connectWallet);
}
