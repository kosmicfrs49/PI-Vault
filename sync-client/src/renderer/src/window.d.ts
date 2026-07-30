import type { PivaultApi } from "../../preload/index";

declare global {
  interface Window {
    pivault: PivaultApi;
  }
}

export {};
