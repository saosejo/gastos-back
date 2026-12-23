// Runs before every test file.

process.env.JWT_SECRET = 'test-secret';


jest.spyOn(console, 'log').mockImplementation(() => {});
