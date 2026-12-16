export interface Subject {
  readonly id: string;
  readonly name: string;
}

export interface Topic {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface AcademicSource {
  readonly sourceId: string;
  readonly content: string;
}

export interface AcademicContext {
  readonly sources: readonly AcademicSource[];
}

export interface TopicPreparationContext {
  readonly subject: Subject;
  readonly topic: Pick<Topic, 'id' | 'name'>;
  readonly learningObjective: string;
  readonly narrativeTheme: string;
  readonly predefinedNarrative?: { readonly title: string; readonly description: string };
  readonly questionCount: number;
  readonly optionsPerQuestion: number;
  readonly academicContext: AcademicContext;
}
