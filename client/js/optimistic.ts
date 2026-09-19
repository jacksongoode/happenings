import { $localEntries, setLocalEntries } from "./state";
import { UI } from "./ui/index";

/**
 * Optimistic update flow: apply the UI change, run the API call, swap in the
 * result; on failure, drop the temp entry and refresh. Own module to dodge
 * the app ⇄ upload circular import.
 */
export async function performOptimisticListUpdate<T>(
	optimisticUpdateFn: () => any,
	apiCallFn: () => Promise<T | null>,
	processSuccessFn: (response: T | null, optimisticData: any) => void,
	successMessage: string,
	errorMessagePrefix: string,
) {
	let optimisticData: any;
	try {
		optimisticData = optimisticUpdateFn();
		const response = await apiCallFn();
		processSuccessFn(response, optimisticData);
		if (response !== undefined) {
			UI.emit("statusUpdate", { message: successMessage });
		}
	} catch (error: any) {
		UI.emit("statusUpdate", {
			message: `${errorMessagePrefix}: ${error?.message || "Unknown error"}`,
			isError: true,
		});
		console.warn("Optimistic update failed, reverting with full refresh.");
		if (optimisticData?.id) {
			setLocalEntries(
				$localEntries.get().filter((entry) => entry.id !== optimisticData.id),
			);
		}
		await UI.refreshList();
	}
}
