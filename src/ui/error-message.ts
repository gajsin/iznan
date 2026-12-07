export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось завершить действие.";
}
