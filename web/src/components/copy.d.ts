export function copyText(text: string, deps?: { clipboard?: { writeText(t: string): Promise<void> }; doc?: Document }): Promise<boolean>
