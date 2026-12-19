import { List } from "@raycast/api";
import { buildTextTranslationDetailMarkdown, buildTranslationDetailMarkdown } from "../lib/markdown";
import { Translation } from "../lib/types";

type TranslationDetailInput = Pick<
  Translation,
  | "type"
  | "word"
  | "translation"
  | "partOfSpeech"
  | "example"
  | "exampleTranslation"
  | "transcription"
  | "forms"
  | "register"
>;

export function buildDetailMarkdown(item: TranslationDetailInput, originalInput?: string): string {
  return item.type === "text"
    ? buildTextTranslationDetailMarkdown(item.word, item.translation)
    : buildTranslationDetailMarkdown(item, originalInput);
}

interface TranslationDetailProps {
  item: Translation;
  originalInput?: string;
}

export function TranslationDetail({ item, originalInput }: TranslationDetailProps) {
  return <List.Item.Detail markdown={buildDetailMarkdown(item, originalInput)} />;
}
