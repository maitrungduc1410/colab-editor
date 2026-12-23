export interface User {
  name: string;
  color: string;
}

const ADJECTIVES = ["Brave", "Calm", "Clever", "Gentle", "Happy", "Lucky", "Quick", "Shiny"];
const ANIMALS = ["Cat", "Dolphin", "Fox", "Koala", "Otter", "Panda", "Rabbit", "Tiger"];

const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];

export const randomUser = (): User => ({
  name: `${pick(ADJECTIVES)} ${pick(ANIMALS)}`,
  color: `hsl(${Math.floor(Math.random() * 360)}, 70%, 40%)`,
});
