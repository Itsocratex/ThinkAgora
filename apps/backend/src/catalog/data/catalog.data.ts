import type { Subject, Topic, TopicPreparationContext } from '../types/catalog.types';

interface CatalogTopicRecord extends Topic {
  readonly subjectId: string;
  readonly preparation?: Omit<TopicPreparationContext, 'subject' | 'topic'>;
}

const VARIABLES_FUNDAMENTALS_CONTENT = `# Variables y manejo de datos en programación

Un programa recibe información, realiza operaciones con ella y produce resultados. Durante este proceso puede necesitar conservar datos para utilizarlos más adelante: una cantidad de artículos, el precio de una compra, el nombre de una persona o la confirmación de que una operación se ha realizado. Las variables permiten identificar estos datos y acceder a sus valores durante la ejecución de un algoritmo.

## Representación de información

Una variable es un elemento identificado por un nombre al que se asocia un valor. El nombre permite referirse al dato sin tener que escribir su valor directamente cada vez que se necesita. En el siguiente fragmento se representa la información de una compra:

\`\`\`text
cantidad ← 4
precioUnitario ← 12
importe ← cantidad * precioUnitario
\`\`\`

El valor de \`importe\` es 48. Los nombres \`cantidad\`, \`precioUnitario\` e \`importe\` representan datos distintos, aunque dos variables podrían contener valores iguales. Un nombre descriptivo permite comprender la función del dato dentro del algoritmo. Por ejemplo, \`precioUnitario\` comunica mejor su propósito que \`p\` cuando el programa también maneja otros precios.

Los lenguajes de programación establecen reglas para formar identificadores: caracteres permitidos, palabras reservadas y distinción entre mayúsculas y minúsculas, entre otras. Estas reglas no son idénticas en todos los lenguajes. En este material se emplean nombres formados por letras, dígitos y guiones bajos, sin espacios y comenzando por una letra.

## Escritura y ejecución de instrucciones

El pseudocódigo representa algoritmos sin exigir la sintaxis de un lenguaje concreto. En este documento, la flecha \`←\` representa asignación. Primero se obtiene el valor de la expresión situada a la derecha y después se establece ese valor en la variable de la izquierda. Las instrucciones de los ejemplos se ejecutan de arriba hacia abajo.

La primera asignación a un nombre establece su valor inicial. En algunos lenguajes se requiere declarar una variable antes de utilizarla; en otros, la primera asignación puede establecer el nombre. Aquí se supone que una variable adquiere un valor al recibir su primera asignación y que no se puede leer antes de ello. No se presupone un valor inicial automático como cero o una cadena vacía.

\`\`\`text
saldo ← 30
retiro ← 8
saldo ← saldo - retiro
\`\`\`

En la tercera instrucción se lee el saldo que existe en ese momento, se resta el retiro y se guarda el resultado en \`saldo\`. El valor final de \`saldo\` es 22. El valor de \`retiro\` continúa siendo 8. La asignación no conserva automáticamente un historial de valores anteriores.

La comparación de igualdad se representa mediante \`=\`. A diferencia de una asignación, una comparación produce un resultado lógico sin cambiar por sí misma los valores comparados. La expresión \`saldo = 22\` es verdadera después de ejecutar el fragmento anterior. Si se escribiera \`saldo ← 22\`, se estaría realizando una operación distinta: establecer el valor de la variable.

## Naturaleza de los datos

Los datos pueden pertenecer a diferentes tipos. Los valores numéricos representan cantidades que pueden intervenir en cálculos. Las cadenas representan texto y se escriben entre comillas. Los valores booleanos, representados aquí como \`VERDADERO\` y \`FALSO\`, expresan el resultado de una condición o un estado lógico.

\`\`\`text
unidades ← 3
peso ← 2.5
codigo ← "003"
confirmado ← FALSO
\`\`\`

Aunque \`unidades\` y \`codigo\` contienen caracteres que representan dígitos al mostrarse, no son el mismo tipo de dato. El primero se utiliza como cantidad; el segundo es una cadena que permite conservar los ceros iniciales de un identificador. El dato adecuado depende del significado que tenga la información y de las operaciones que se necesiten realizar con ella.

El sistema de tipos de cada lenguaje determina qué valores son admisibles y qué operaciones pueden aplicarse. Algunos lenguajes requieren especificar un tipo en la declaración; otros determinan los tipos durante la ejecución. Las conversiones entre números y texto también dependen del lenguaje. En los ejemplos de este documento no se supone ninguna conversión implícita entre tipos distintos. Las operaciones aritméticas se realizan sobre datos numéricos y las comparaciones de orden sobre cantidades numéricas compatibles.

## Cálculos y relaciones entre valores

Una expresión combina valores, nombres y operadores para obtener un resultado. Por ejemplo, \`cantidad * precioUnitario\` usa dos variables para calcular un importe. Una expresión puede contener también valores literales, es decir, valores escritos directamente en el algoritmo.

\`\`\`text
precio ← 40
descuento ← 5
envio ← 3
total ← precio - descuento + envio
\`\`\`

El resultado de la última expresión es 38. Los operadores aritméticos \`+\`, \`-\`, \`*\` y \`/\` tienen el significado matemático habitual en este pseudocódigo; \`/\` representa división real. Los paréntesis permiten indicar de manera explícita qué operación debe realizarse primero. Por ejemplo, \`(2 + 3) * 4\` produce 20, mientras que \`2 + 3 * 4\` produce 14.

Calcular una expresión no implica necesariamente modificar las variables que aparecen en ella. Si se guarda su resultado en otra variable, las variables utilizadas para calcularlo conservan sus valores. En cambio, cuando el resultado se asigna a una de las variables de la expresión, se actualiza esa variable con el valor calculado.

Las comparaciones también pueden emplearse para obtener información útil. Si una aplicación registra \`disponibles ← 7\` y \`solicitados ← 4\`, la expresión \`disponibles ≥ solicitados\` produce un valor lógico verdadero. Ese resultado puede guardarse en una variable como \`pedidoPosible\`. En este caso, la variable no representa una cantidad, sino una condición calculada en un instante determinado.

## Datos que cambian durante la ejecución

El conjunto de valores actuales de las variables forma parte del estado del programa. Este estado puede cambiar a medida que se ejecutan instrucciones. Por ello, el significado de un cálculo depende tanto de las operaciones como del momento en que se realizan.

\`\`\`text
existencias ← 20
reservadas ← 6
disponibles ← existencias - reservadas
existencias ← existencias + 5
\`\`\`

Después de estas cuatro instrucciones, \`existencias\` vale 25, \`reservadas\` vale 6 y \`disponibles\` mantiene el valor 14. La última asignación no vuelve a ejecutar automáticamente el cálculo anterior. Para actualizar \`disponibles\` con las nuevas existencias tendría que ejecutarse de nuevo la expresión correspondiente.

En este pseudocódigo, asignar un valor simple de una variable a otra copia el valor que existe en ese momento. Así, si \`copia ← existencias\` se ejecuta cuando \`existencias\` vale 25, una modificación posterior de \`existencias\` no altera por sí sola \`copia\`. Esta explicación se limita a números, cadenas y booleanos; el tratamiento de referencias a objetos o colecciones depende del lenguaje y no se aborda aquí.

El orden de las instrucciones puede afectar el resultado. Considérese el intercambio de dos valores:

\`\`\`text
primero ← 7
segundo ← 12
temporal ← primero
primero ← segundo
segundo ← temporal
\`\`\`

Al terminar, \`primero\` vale 12 y \`segundo\` vale 7. La variable \`temporal\` conserva el valor que se perdería al actualizar \`primero\`. El mismo conjunto de asignaciones, ejecutado en otro orden, podría producir un estado diferente.

El uso de nombres adecuados, valores iniciales conocidos y operaciones compatibles con los datos ayuda a representar correctamente un problema. Para comprender el comportamiento de un algoritmo, es útil distinguir el nombre de una variable, el valor que tiene en un momento concreto y la instrucción que puede modificarlo.`;

export const CATALOG_SUBJECTS: readonly Subject[] = [
  { id: 'sub_01', name: 'Programación' },
];

export const CATALOG_TOPICS: readonly CatalogTopicRecord[] = [
  {
    id: 'topic_01',
    subjectId: 'sub_01',
    name: 'Variables',
    description: '¿Cómo guarda y actualiza un programa un dato que cambia mientras se ejecuta?',
    preparation: {
      learningObjective: 'Comprender cómo se representan y manipulan datos mediante variables.',
      narrativeTheme: 'Fútbol',
      questionCount: 6,
      optionsPerQuestion: 4,
      academicContext: {
        sources: [
          {
            sourceId: 'variables-001',
            content: VARIABLES_FUNDAMENTALS_CONTENT,
          },
        ],
      },
    },
  },
  {
    id: 'topic_02',
    subjectId: 'sub_01',
    name: 'Condicionales',
    description: '¿Cómo decide un programa qué camino tomar según una condición lógica?',
  },
  {
    id: 'topic_03',
    subjectId: 'sub_01',
    name: 'Bucles e interacción',
    description: '¿Cómo repite un programa un bloque de instrucciones sin duplicar código?',
  },
  {
    id: 'topic_04',
    subjectId: 'sub_01',
    name: 'Funciones y parámetros',
    description: '¿Cómo organizamos instrucciones reutilizables que reciben datos y devuelven un resultado?',
  },
];
