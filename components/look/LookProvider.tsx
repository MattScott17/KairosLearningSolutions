"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { landingSchema } from "@/lib/landing-schema";
import { matchProgram, type Match } from "@/lib/look";
import { useFormSubmit } from "@/lib/useFormSubmit";

export type Answers = { grade: string; need: string; name: string; phone: string };

type LookState = {
  answers: Answers;
  setAnswer: (field: keyof Answers, value: string) => void;
  match: Match | null;
  /** The form the visitor last submitted, so errors only show where they are looking. */
  activeForm: string;
  send: (formId: string, form: HTMLFormElement) => Promise<void>;
} & Pick<ReturnType<typeof useFormSubmit>, "status" | "errorMsg" | "fieldErrors">;

const LookContext = createContext<LookState | null>(null);

/** One set of answers behind both interest forms and the program list. */
export function LookProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [answers, setAnswers] = useState<Answers>({ grade: "", need: "", name: "", phone: "" });
  const [activeForm, setActiveForm] = useState("");
  const { status, errorMsg, fieldErrors, submit } = useFormSubmit(landingSchema, "/api/lp-callback");

  const match = useMemo(() => matchProgram(answers.grade, answers.need), [answers.grade, answers.need]);

  async function send(formId: string, form: HTMLFormElement) {
    setActiveForm(formId);
    const company = new FormData(form).get("company") ?? "";
    await submit(
      { ...answers, company, program: match?.program?.apiName ?? "Not sure yet", page: pathname },
      form
    );
  }

  const setAnswer = (field: keyof Answers, value: string) =>
    setAnswers((prev) => ({ ...prev, [field]: value }));

  return (
    <LookContext.Provider value={{ answers, setAnswer, match, activeForm, send, status, errorMsg, fieldErrors }}>
      {children}
    </LookContext.Provider>
  );
}

export function useLook() {
  const value = useContext(LookContext);
  if (!value) throw new Error("useLook must be used inside LookProvider");
  return value;
}
