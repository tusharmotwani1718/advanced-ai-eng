// Import readline module to take input from CLI
const readline = require('readline');

// Create interface for input and output streams
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

// Function to check eligibility
const checkEligibility = (age) => {
  switch(true) {
    case age > 18:
      console.log('You are eligible');
      break;
    default:
      console.log('You are not eligible');
      break;
  }
};

// Ask user for age input
rl.question('Please enter your age: ', (input) => {
  const age = parseInt(input.trim(), 10);

  if (isNaN(age)) {
    console.log('Invalid input. Please enter a number.');
  } else {
    checkEligibility(age);
  }

  rl.close();
});
