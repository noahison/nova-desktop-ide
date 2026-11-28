import { QueryClient } from "@tanstack/react-query";

// One client for the whole window. Local requests are not retried: the backend
// already answered, and a retry would only repeat a rejected write.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, structuralSharing: true },
  },
});
